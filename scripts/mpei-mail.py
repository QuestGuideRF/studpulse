import base64;import email;from email import policy;import imaplib;import json;import re;import quopri;import signal;import socket;import ssl;import sys;from datetime import datetime,timezone;from html.parser import HTMLParser;HOST="mail.mpei.ru";BATCH_SIZE=40;SYNC_WINDOW=10000;FOLDER_NAMES={"sent":{"sent","sent items","sent messages","отправленные","отправленные элементы"},"trash":{"trash","deleted","deleted items","deleted messages","корзина","удаленные","удаленные элементы","удаленные сообщения"},};MAIL_FLAGS={"read":r"\Seen","flagged":r"\Flagged"}
class MailError(Exception):pass
class TextOnly(HTMLParser):
 def __init__(self):super().__init__();self.parts=[];self.hidden=None
 def handle_starttag(self,tag,attrs):
  if tag in("script","style"):self.hidden=tag
  elif tag in("br","p","div","li","tr"):self.parts.append("\n")
 def handle_endtag(self,tag):
  if tag==self.hidden:self.hidden=None
 def handle_data(self,text):
  if not self.hidden:self.parts.append(text)
def checked(response):
 status,data=response
 if status!="OK":raise MailError("upstream")
 return data
def response_number(client,name):
 _,data=client.response(name)
 if not data or not data[-1]or not data[-1].isdigit()or int(data[-1])<=0:raise MailError("upstream")
 return int(data[-1])
def quoted(value):
 if isinstance(value,str):value=value.encode("ascii")
 if any(byte in value for byte in(b"\0",b"\r",b"\n")):raise MailError("folder")
 return b'"'+value.replace(b"\\",b"\\\\").replace(b'"',b'\\"')+b'"'
def display_folder(value):
 def decode(match):encoded=match.group(1).replace(",","/");return base64.b64decode(encoded+"="*(-len(encoded)%4)).decode("utf-16-be")if encoded else"&"
 try:return re.sub(r"&([A-Za-z0-9+,]*)-",decode,value.decode("utf-8"))
 except(ValueError,UnicodeError):return None
def resolve_folder(client,folder,request):
 if folder=="inbox":return b"INBOX"
 if folder not in FOLDER_NAMES:raise MailError("folder")
 configured=request.get("folderNames",{}).get(folder,"").casefold();candidates={}
 for row in checked(client.list()):
  line,literal=row if isinstance(row,tuple)else(row,None)
  if not isinstance(line,bytes):continue
  info=re.fullmatch(rb'\(([^)]*)\)\s+(?:NIL|"(?:[^"\\]|\\.)*")\s+(.+)',line,re.I)
  if not info:continue
  flags=set(info.group(1).lower().split())
  if b"\\noselect"in flags:continue
  name=literal if literal is not None else info.group(2)
  if name.startswith(b'"')and name.endswith(b'"')and literal is None:name=re.sub(rb'\\(["\\])',rb'\1',name[1:-1])
  label=display_folder(name)
  if not label or any(byte in name for byte in(b"\0",b"\r",b"\n")):continue
  normalized=label.casefold().replace("ё","е")
  if configured and configured in(label.casefold(),name.decode("ascii","replace").casefold()):candidates[name]=3
  elif("\\"+folder).encode()in flags:candidates[name]=2
  elif normalized in FOLDER_NAMES[folder]:candidates[name]=1
 if not candidates:raise MailError("folder")
 priority=max(candidates.values());matches=[name for name,rank in candidates.items()if rank==priority]
 if len(matches)!=1:raise MailError("folder")
 return matches[0]
def fields(client,sequence,*,uid=False,reply=False):
 names="FROM TO SUBJECT"
 if reply:names+=" REPLY-TO MESSAGE-ID"
 query="(UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS ({})])".format(names)
 response=client.uid("FETCH",sequence,query) if uid else client.fetch(sequence,query)
 rows=[];metadata=header=b""
 for piece in checked(response):
  if isinstance(piece,tuple):
   prefix,header=piece
   metadata+=b" "+prefix
  elif isinstance(piece,bytes) and piece.endswith(b")"):
   metadata+=b" "+piece
   key=re.search(rb"\bUID (\d+)\b",metadata)
   if key and header:
    msg=email.message_from_bytes(header,policy=policy.default)
    stamp=imaplib.Internaldate2tuple(metadata)
    date=datetime(*stamp[:6]).astimezone(timezone.utc).isoformat() if stamp else None
    flags={flag.lower() for flag in imaplib.ParseFlags(metadata)}
    row={"uid":int(key.group(1)),"subject":str(msg.get("Subject") or "Без темы")[:180],
         "from":str(msg.get("From") or "")[:300],"to":str(msg.get("To") or "")[:300],
         "date":date,"unread":b"\\seen" not in flags,"flagged":b"\\flagged" in flags}
    if reply:row.update(reply_fields(msg))
    rows.append(row)
   metadata=header=b""
 return rows

def reply_fields(message):
 for key in ("Reply-To","From"):
  address=getattr(message.get(key),"addresses",())
  if len(address)==1 and address[0].username and address[0].domain:
   return {"replyAddress":address[0].addr_spec,"messageId":str(message.get("Message-ID") or "").strip()[:254]}
 return {"replyAddress":"","messageId":""}

_STRUCTURE_TOKEN=re.compile(rb'\s*(\(|\)|"(?:[^"\\]|\\.)*"|[^\s()]+)')
def read_structure(client,uid):
 pieces=checked(client.uid("FETCH",str(uid),"(BODYSTRUCTURE)"))
 result=[]
 for piece in pieces:
  if isinstance(piece,tuple):
   prefix,value=piece
   result.append(re.sub(rb"\{\d+\}$",b"",prefix)+b'"'+value.replace(b"\\",b"\\\\").replace(b'"',b'\\"')+b'"')
  elif isinstance(piece,bytes):
   result.append(piece)
 metadata=b" ".join(result)
 match=re.search(rb"\bBODYSTRUCTURE\s+",metadata,re.I)
 if not match or len(metadata)>1024*1024:raise MailError("structure")
 depth=[]
 for item in _STRUCTURE_TOKEN.finditer(metadata,match.end()):
  token=item[1]
  if token==b"(":
   if len(depth)>=48:raise MailError("structure")
   depth.append([])
  elif token==b")":
   if not depth:raise MailError("structure")
   value=depth.pop()
   if not depth:return value
   depth[-1].append(value)
  elif depth:
   if token.startswith(b'"'):value=re.sub(rb'\\(.)',rb'\1',token[1:-1]).decode("utf-8","replace")
   else:value=None if token.upper()==b"NIL" else token.decode("ascii","replace")
   depth[-1].append(value)
 raise MailError("structure")

def body_parts(node,section="",depth=0):
 if not isinstance(node,list) or not node or depth>12:return
 if isinstance(node[0],list):
  for index,child in enumerate(node,1):
   if not isinstance(child,list) or index>100:break
   prefix="{}.{}".format(section,index) if section else str(index)
   yield from body_parts(child,prefix,depth+1)
  return
 if len(node)<7:return
 main=str(node[0]).lower();sub=str(node[1]).lower()
 index=9 if main=="text" else 11 if (main,sub)==("message","rfc822") else 8
 disposition=node[index] if len(node)>index and isinstance(node[index],list) else []
 params=node[2] if isinstance(node[2],list) else []
 names=disposition[1] if len(disposition)>1 and isinstance(disposition[1],list) else []
 attributes={str(k).lower():str(v) for k,v in zip(params[::2],params[1::2])}
 filenames={str(k).lower():str(v) for k,v in zip(names[::2],names[1::2])}
 filename=filenames.get("filename") or attributes.get("name")
 attachment=bool(filename or (disposition and str(disposition[0]).lower()=="attachment") or main!="text")
 yield {"part":section or "1","name":(filename or ("message.eml" if main=="message" else "attachment"))[:255],
        "attachment":attachment,"mime":main+"/"+sub,"charset":attributes.get("charset","utf-8"),
        "encoding":str(node[5]).lower(),"size":int(node[6]) if str(node[6]).isdigit() else None}

def part_bytes(client,uid,section,limit):
 data=bytearray();truncated=False
 while len(data)<limit:
  count=min(1024*1024,limit-len(data))
  answer=checked(client.uid("FETCH",str(uid),"(BODY.PEEK[{}]<{}.{}>)".format(section,len(data),count)))
  payload=next((record[1] for record in answer if isinstance(record,tuple)),None)
  if payload is None:raise MailError("attachment")
  if len(payload)>count:raise MailError("size")
  data.extend(payload)
  if len(payload)<count:return data,False
 return data,True

def decoded_part(data,encoding,truncated):
 if encoding=="base64":
  clean=re.sub(rb"[^A-Za-z0-9+/=]",b"",data)
  if truncated:clean=clean[:len(clean)//4*4]
  return base64.b64decode(clean)
 if encoding=="quoted-printable":return quopri.decodestring(data)
 return bytes(data)

def read_message(client,uid,part=None):
 headers=fields(client,str(uid),uid=True,reply=True) if part is None else None
 if part is None and not headers:raise MailError("missing")
 sections=list(body_parts(read_structure(client,uid)))
 attachments=[item for item in sections if item["attachment"]][:100]
 if part is not None:
  selected=next((item for item in attachments if item["part"]==part),None)
  if selected is None:raise MailError("attachment")
  limit=128*1024*1024
  if selected["size"] is not None and selected["size"]>limit:raise MailError("size")
  payload,truncated=part_bytes(client,uid,part,limit+1)
  if len(payload)>limit:raise MailError("size")
  return {"name":selected["name"]},decoded_part(payload,selected["encoding"],truncated)
 texts=[item for item in sections if not item["attachment"] and item["mime"] in ("text/plain","text/html")]
 selected=next((item for item in texts if item["mime"]=="text/plain"),texts[0] if texts else None)
 text="";truncated=False
 if selected:
  payload,truncated=part_bytes(client,uid,selected["part"],2*1024*1024)
  data=decoded_part(payload,selected["encoding"],truncated)
  try:text=data.decode(selected["charset"],"replace")
  except LookupError:text=data.decode("utf-8","replace")
  if selected["mime"]=="text/html":
   parser=TextOnly();parser.feed(text);text="".join(parser.parts)
  text=text.strip()
 listed=[{"part":item["part"],"name":item["name"],"downloadable":True} for item in attachments]
 return dict(headers[0],text=text[:512*1024],attachments=listed,textTruncated=truncated or len(text)>512*1024),None
def search_uids(client,criteria):result=checked(client.uid("SEARCH",None,*criteria));return sorted({int(uid)for uid in(result[0]or b"").split()if uid.isdigit()},reverse=True)
def sync_folder(client,request,validity,next_uid):
 saved=request.get("cursor",{});initial=saved.get("validity")!=validity or not saved.get("nextUid");previous_next=next_uid if initial else saved["nextUid"];before=next_uid if initial else saved.get("scanBefore",0);scanning=bool(before)or request.get("rescan",False);new=previous_next<next_uid
 if new:first,last=previous_next,min(next_uid-1,previous_next+SYNC_WINDOW-1)
 elif scanning:last=(before or next_uid)-1;first=max(1,last-SYNC_WINDOW+1)
 else:last=next_uid-1;first=max(1,last-SYNC_WINDOW+1)
 uids=[uid for uid in search_uids(client,["UNDELETED","UID","{}:{}".format(first,last)])if first<=uid<=last]if last>=first else[]
 if new:uids.reverse()
 remaining=len(uids)>BATCH_SIZE;uids=uids[:BATCH_SIZE];items=fields(client,",".join(map(str,uids)),uid=True)if uids else[]
 if new:
  if remaining:last=uids[-1]
  previous_next=last+1
 elif remaining:first=uids[-1]
 elif not scanning and uids:first=uids[-1]
 if not new and scanning:before=first if first>1 else 0
 unread=search_uids(client,["UNSEEN","UNDELETED"])if request.get("folder")=="inbox"else None;return{"uidValidity":validity,"nextUid":previous_next,"scanBefore":before,"scanCompleted":scanning and not new and not before,"range":[first,last],"uids":uids,"items":items,"unread":len(unread)if unread is not None else None,"more":bool(before)or previous_next<next_uid}
def copy_uid(client,uid):
 _,values=client.response("COPYUID")
 for value in values or():
  if value:
   match=re.fullmatch(rb"(\d+) (\d+) (\d+)",value.strip())
   if match and int(match.group(2))==uid:return{"validity":int(match.group(1)),"uid":int(match.group(3))}
 return None
def move_message(client,request,folder,can_move,can_copy):
 uid=request["uid"];destination="inbox"if folder=="trash"else"trash";target=quoted(resolve_folder(client,destination,request));copy=request.get("pendingCopy")
 if can_move and not copy:imaplib.Commands.setdefault("MOVE",("SELECTED",));checked(client.uid("MOVE",str(uid),target));return{"saved":True,"folder":destination,"copy":copy_uid(client,uid)}
 if not copy:checked(client.uid("COPY",str(uid),target));copy=copy_uid(client,uid)or{"copied":True}
 try:
  checked(client.uid("STORE",str(uid),"+FLAGS.SILENT",r"(\Deleted)"))
  if can_copy:checked(client.uid("EXPUNGE",str(uid)))
 except(MailError,OSError,imaplib.IMAP4.error):return{"saved":False,"folder":destination,"copy":copy}
 return{"saved":True,"folder":destination,"copy":copy}
def delete_selected(client, request, next_uid):
 # A fixed upper bound keeps messages delivered after the operation began out of the selection.
 targets = search_uids(client, ["UID", "1:{}".format(next_uid-1)]) if request.get("empty") and next_uid > 1 else request.get("uids", [request.get("uid")])
 targets = sorted({uid for uid in targets if isinstance(uid, int) and 0 < uid < next_uid})
 deleted, failed = [], []
 for start in range(0, len(targets), 200):
  batch = targets[start:start+200]
  selection = ",".join(map(str,batch))
  present = search_uids(client, ["UID", selection])
  if present:
   uid_set = ",".join(map(str,present))
   status, _ = client.uid("STORE",uid_set,"+FLAGS.SILENT",r"(\Deleted)")
   if status == "OK":
    client.uid("EXPUNGE",uid_set)
  remaining = set(search_uids(client,["UID",selection]))
  deleted.extend(uid for uid in batch if uid not in remaining)
  failed.extend(uid for uid in batch if uid in remaining)
 return {"saved":not failed,"deleted":deleted,"failed":failed}

def operate(client,request):
 action=request["action"]
 if action=="sent-folder":return{"folder":display_folder(resolve_folder(client,"sent",request))},None
 folder=request.get("folder","inbox")
 if action=="delete"and folder!="trash":raise MailError("folder")
 target=resolve_folder(client,folder,request);checked(client.select("INBOX"if folder=="inbox"else quoted(target),readonly=action not in("flags","move","delete","read-all")));validity=response_number(client,"UIDVALIDITY");next_uid=response_number(client,"UIDNEXT");base={"uidValidity":validity,"uidNext":next_uid};capabilities={cap.decode("ascii")if isinstance(cap,bytes)else cap for cap in getattr(client,"capabilities",())}
 if((action in("message","move","sync")and not capabilities.intersection({"MOVE","UIDPLUS"}))or(action=="delete"and not capabilities.intersection({"UIDPLUS","IMAP4REV2"}))):
  status,values=client.capability()
  if status=="OK":capabilities.update(cap for value in values if value for cap in value.decode("ascii","ignore").upper().split())
 can_move="MOVE"in capabilities;can_copy=bool(capabilities.intersection({"UIDPLUS","IMAP4REV2"}))
 if action=="sync":return dict(sync_folder(client,request,validity,next_uid),canMove=can_move or can_copy),None
 if action=="read-all":
  through=next_uid-1
  if through>0 and search_uids(client,["UNSEEN","UNDELETED","UID","1:{}".format(through)]):
   checked(client.uid("STORE","1:{}".format(through),"+FLAGS.SILENT",r"(\Seen)"))
  unread=search_uids(client,["UNSEEN","UNDELETED"])
  if any(uid<=through for uid in unread):raise MailError("upstream")
  return dict(base,saved=True,throughUid=through,unread=len(unread)),None
 if action=="poll":
  cursor=request["nextUid"];items=[]
  if request["validity"]==validity and 0<cursor<next_uid:
   found=checked(client.uid("SEARCH",None,"UID","{}:{}".format(cursor,next_uid-1)));uids=sorted({int(uid)for uid in(found[0]or b"").split()if uid.isdigit()and cursor<=int(uid)<next_uid});batch=uids[:BATCH_SIZE]
   if batch:
    items=fields(client,",".join(map(str,batch)),uid=True)
    if len(uids)>BATCH_SIZE:base["uidNext"]=batch[-1]+1
  unread=len(search_uids(client,["UNSEEN","UNDELETED"]));return dict(base,items=items,more=base["uidNext"]<next_uid,unread=unread),None
 if action not in("message","attachment","flags","move","delete"):raise MailError("upstream")
 if request["validity"]!=validity:raise MailError("changed")
 if action=="delete":
  if not can_copy:raise MailError("delete_unsupported")
  result=delete_selected(client,request,next_uid)
  if "uid" in request and not result["saved"]:raise MailError("delete_incomplete")
  return result,None
 if action in("flags","move"):
  uid=str(request["uid"])
  if action=="move":
   pending=request.get("pendingCopy");criteria=["UID",uid]if pending else["UID",uid,"UNDELETED"]
   if request["uid"]not in search_uids(client,criteria):
    if pending:return{"saved":True,"folder":"inbox"if folder=="trash"else"trash","copy":pending},None
    raise MailError("missing")
   return move_message(client,request,folder,can_move,can_copy),None
  if not fields(client,uid,uid=True):raise MailError("missing")
  flag=MAIL_FLAGS.get(request["flag"])
  if not flag or not isinstance(request["value"],bool):raise MailError("upstream")
  mode="+FLAGS.SILENT"if request["value"]else"-FLAGS.SILENT";checked(client.uid("STORE",uid,mode,"("+flag+")"));return{"saved":True},None
 result,binary=read_message(client,request["uid"],request.get("part"))
 if action=="message":result["canMove"]=can_move or can_copy
 return result,binary
def main():
 socket.setdefaulttimeout(7)
 if hasattr(signal,"SIGALRM"):signal.signal(signal.SIGALRM,lambda*_:timeout());signal.alarm(35)
 if len(sys.argv)==3 and sys.argv[1]in("--check","--probe"):
  if sys.version_info<(3,6):sys.exit(1)
  try:context=ssl.create_default_context(cafile=sys.argv[2])
  except OSError:print("IMAP TLS: PEM не удалось прочитать или разобрать.",file=sys.stderr);sys.exit(1)
  if sys.argv[1]=="--probe":
   try:
    with socket.create_connection((HOST,993),timeout=7)as transport:
     with context.wrap_socket(transport,server_hostname=HOST)as tls:print("IMAP {}:993 / {} / Verification: OK".format(HOST,tls.version()))
   except ssl.SSLError as error:code=getattr(error,"verify_code",None);reason=getattr(error,"reason",None);message="проверка сертификата не пройдена"if code is not None else"не удалось согласовать защищённое соединение";print("IMAP TLS: {} ({}).".format(message,code if code is not None else reason or"SSL"),file=sys.stderr);sys.exit(1)
   except(OSError,MailError)as error:print("IMAP {}:993 недоступен ({}, код {}).".format(HOST,type(error).__name__,getattr(error,"errno",None)),file=sys.stderr);sys.exit(1)
  return
 request=json.load(sys.stdin);login=request["login"]
 if not re.fullmatch(r"[A-Za-z0-9._-]{1,64}",login):raise MailError("auth")
 try:context=ssl.create_default_context(cafile=request.get("caFile")or None)
 except(OSError,ssl.SSLError):raise MailError("ca")
 client=imaplib.IMAP4_SSL(HOST,993,ssl_context=context)
 try:
  secret=("\0"+login+"\0"+request["password"]).encode("utf-8")
  try:client.authenticate("PLAIN",lambda _:secret)
  except imaplib.IMAP4.abort:raise
  except imaplib.IMAP4.error as error:
   if re.search(r"authenticationfailed|authenticate failed|logon failure|invalid credentials|authentication failed",str(error),re.I):raise MailError("auth")
   raise MailError("upstream")
  result,binary=operate(client,request);sys.stdout.buffer.write((json.dumps({"data":result},ensure_ascii=False)+"\n").encode("utf-8","replace"))
  if binary is not None:sys.stdout.buffer.write(binary)
 finally:
  try:client.logout()
  except(imaplib.IMAP4.error,OSError,MailError):pass
def timeout():raise MailError("network")
if __name__=="__main__":
 try:main()
 except MailError as error:print(json.dumps({"error":str(error)}))
 except ssl.SSLError:print('{"error":"tls"}')
 except OSError:print('{"error":"network"}')
 except(ValueError,KeyError,TypeError,imaplib.IMAP4.error):print('{"error":"upstream"}')
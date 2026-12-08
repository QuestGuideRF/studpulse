<?php

declare(strict_types=1);

// CLI-вход для работы с цепочкой доверия TLS университетской почты.

if (PHP_SAPI !== 'cli') {
    exit(1);
}
$expected = [
    'a66ece67b4a274307d1f5e1e68cac932daa4ff04275e4d045deced3f4bf35a16' => ['public-PUBLICCA-CA', 'MPEI (TU)'],
    'f89ba54f0670bb5b9e7536b55aca11b11b7778c7f6aa82f6d553120471e12714' => ['MPEI (TU)', 'MPEI (TU)'],
];
$input = stream_get_contents(STDIN, 262145);
if (!$input || strlen($input) > 262144) {
    exit(1);
}
preg_match_all(
    '/-----BEGIN CERTIFICATE-----\s*[A-Za-z0-9+\/=\r\n]+-----END CERTIFICATE-----/',
    $input,
    $matches
);
$certificates = $matches[0];
if (!$certificates) {
    $pkcs7 = str_starts_with(ltrim($input), '-----BEGIN') ? trim($input) . "\n" : "-----BEGIN PKCS7-----\n" . chunk_split(base64_encode($input), 64, "\n") . "-----END PKCS7-----\n";
    if (!@openssl_pkcs7_read($pkcs7, $certificates)) {
        exit(1);
    }
}
$validated = $objects = [];
foreach ($certificates as $pem) {
    $cert = @openssl_x509_read($pem);
    if (!$cert) {
        exit(1);
    }
    $fingerprint = openssl_x509_fingerprint($cert, 'sha256');
    if (!isset($expected[$fingerprint])) {
        continue;
    }
    [$subject, $issuer] = $expected[$fingerprint];
    $info = openssl_x509_parse($cert);
    if (
        !$info
        || ($info['subject']['CN'] ?? null) !== $subject
        || ($info['issuer']['CN'] ?? null) !== $issuer
        || !str_contains($info['extensions']['basicConstraints'] ?? '', 'CA:TRUE')
        || !str_contains($info['extensions']['keyUsage'] ?? '', 'Certificate Sign')
        || $info['validFrom_time_t'] > time()
        || $info['validTo_time_t'] <= time()
        || !openssl_x509_export($cert, $canonical)
    ) {
        exit(1);
    }
    $validated[$fingerprint] = $canonical;
    $objects[$fingerprint] = $cert;
}

if (count($validated) !== count($expected)) {
    exit(1);
}
[$intermediate, $root] = array_keys($expected);
$key = openssl_pkey_get_public($objects[$root]);
if (
    !$key
    || openssl_x509_verify($objects[$root], $key) !== 1
    || openssl_x509_verify($objects[$intermediate], $key) !== 1
) {
    exit(1);
}
echo $validated[$intermediate], $validated[$root];

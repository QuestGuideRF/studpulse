<?php
declare(strict_types=1);

use StudPulse\Ntb\Controller;

return [
    ['POST', '/ntb/ticket', 'settings:write', Controller::class, 'ticket', 'request'],
    ['POST', '/ntb/order', 'settings:write', Controller::class, 'order', 'request'],
    ['GET', '/ntb/order-options', 'profile:read', Controller::class, 'orderOptions', 'request'],
    ['GET','/ntb/options','profile:read',Controller::class,'options','request'],
    ['POST','/ntb/search','profile:read',Controller::class,'search','request'],
    ['GET','/ntb/book','profile:read',Controller::class,'book','request'],
    ['GET','/ntb/copies','profile:read',Controller::class,'copies','request'],
    ['GET','/ntb/info','profile:read',Controller::class,'info','request'],
    ['GET','/ntb/selections','profile:read',Controller::class,'selections','request'],
    ['POST','/ntb/selections','settings:write',Controller::class,'change','request'],
    ['GET','/ntb/connection','profile:read',Controller::class,'connection','request'],
    ['GET','/ntb/reader','profile:read',Controller::class,'reader','request'],
    ['GET','/ntb/history','profile:read',Controller::class,'history','request'],
];

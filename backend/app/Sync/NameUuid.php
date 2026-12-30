<?php

namespace App\Sync;

/** Ids that every device works out by itself, as in frontend/src/uuid.ts: what has one can only exist once. */
final class NameUuid
{
    private function __construct() {}

    /** The version 5 UUID of a name inside a namespace. Any id the operations allow will do as a namespace. */
    public static function of(string $namespace, string $name): string
    {
        $hash = sha1(hex2bin(str_replace('-', '', $namespace)).$name);
        $variant = dechex(hexdec($hash[16]) & 0x3 | 0x8);

        return implode('-', [
            substr($hash, 0, 8), substr($hash, 8, 4), '5'.substr($hash, 13, 3), $variant.substr($hash, 17, 3), substr($hash, 20, 12),
        ]);
    }
}

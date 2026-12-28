<?php

namespace App\Enums;

enum Role: string
{
    case Cashier = 'cashier';
    case Operator = 'operator';
    case Admin = 'admin';
}

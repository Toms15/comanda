<?php

namespace App\Enums;

/** Where the operator has got to with an order. Being cancelled is not one of these: that is up to the cashier. */
enum OrderStatus: string
{
    case New = 'new';
    case Preparing = 'preparing';
    case Ready = 'ready';
    case Delivered = 'delivered';
}

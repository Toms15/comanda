<?php

namespace App\Enums;

enum OperationType: string
{
    /** Its id is the id of the evening. */
    case EveningOpen = 'evening.open';
    /** Its id is the id of the order. */
    case OrderCreate = 'order.create';
    case OrderReceived = 'order.received';
    case OrderStatus = 'order.status';

    /** The only role that can do it. */
    public function author(): Role
    {
        return match ($this) {
            self::EveningOpen, self::OrderCreate => Role::Cashier,
            self::OrderReceived, self::OrderStatus => Role::Operator,
        };
    }
}

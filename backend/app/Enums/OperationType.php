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
    /** Pieces ready to be sold, or the correction of those loaded by mistake. */
    case StockMovement = 'stock.movement';
    case ProductStatus = 'product.status';

    /** Those known to the apps that do not say which ones they know, because they were made before the others. */
    public const FIRST = ['evening.open', 'order.create', 'order.received', 'order.status'];

    /** The only role that can do it. */
    public function author(): Role
    {
        return match ($this) {
            self::EveningOpen, self::OrderCreate => Role::Cashier,
            self::OrderReceived, self::OrderStatus, self::StockMovement, self::ProductStatus => Role::Operator,
        };
    }
}

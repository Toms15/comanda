<?php

namespace App\Enums;

enum OperationType: string
{
    /** Its id is the id of the evening. */
    case EveningOpen = 'evening.open';
    /** Closings and reopenings of an evening share one sequence: the highest counts. */
    case EveningClose = 'evening.close';
    case EveningReopen = 'evening.reopen';
    /** Its id is the id of the order. */
    case OrderCreate = 'order.create';
    /** One for each order at most, with an id that comes from it. So does the outcome. */
    case OrderCancel = 'order.cancel';
    /** What became of the money of a cancelled order that turned out to be delivered. */
    case OrderResolve = 'order.resolve';
    case OrderReceived = 'order.received';
    case OrderStatus = 'order.status';
    /** Pieces ready to be sold, or the correction of those loaded by mistake. */
    case StockMovement = 'stock.movement';
    case ProductStatus = 'product.status';
    /**
     * The difference between the pieces counted and the stock known. Apart from the other movements: the apps made before it
     * already know those, and with one of a new kind they would refuse the whole page.
     */
    case StockAdjustment = 'stock.adjustment';

    /** Those known to the apps that do not say which ones they know, because they were made before the others. */
    public const FIRST = ['evening.open', 'order.create', 'order.received', 'order.status'];

    /**
     * The roles that can do it. The admin has no queue: what it does is not received from a device, but made by the server.
     *
     * @return list<Role>
     */
    public function authors(): array
    {
        return match ($this) {
            self::EveningOpen, self::EveningClose, self::EveningReopen, self::OrderCreate, self::OrderCancel, self::OrderResolve => [Role::Cashier],
            self::OrderReceived, self::OrderStatus, self::StockMovement, self::ProductStatus => [Role::Operator],
            self::StockAdjustment => [Role::Operator, Role::Admin],
        };
    }
}

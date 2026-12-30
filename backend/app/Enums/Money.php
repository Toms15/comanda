<?php

namespace App\Enums;

/** What became of the money of a cancelled order. */
enum Money: string
{
    /** Given back to the customer: the order does not count in the takings. */
    case Refunded = 'refunded';
    /** Still in the drawer: it counts. */
    case Kept = 'kept';
}

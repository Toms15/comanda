<?php

namespace App\Enums;

/** What the operator says about a product, whatever its stock is. */
enum ProductStatus: string
{
    case Available = 'available';
    /** More are being made: those there are can still be sold. */
    case Reworking = 'reworking';
    case SoldOut = 'sold_out';
}

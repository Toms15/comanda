<?php

use Illuminate\Foundation\Testing\DatabaseMigrations;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

pest()->extend(TestCase::class)->use(RefreshDatabase::class)->in('Feature');

// Tests that change the schema or need other connections to see their data: no transaction around them.
pest()->extend(TestCase::class)->use(DatabaseMigrations::class)->in('Committed');

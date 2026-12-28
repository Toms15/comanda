<?php

namespace Database\Seeders;

use App\Enums\Role;
use App\Models\User;
use Illuminate\Database\Seeder;
use RuntimeException;

/**
 * Accounts for the Playwright suite, which generates a new password on every run.
 */
class E2eSeeder extends Seeder
{
    public function run(): void
    {
        $password = getenv('E2E_PASSWORD') ?: throw new RuntimeException('E2E_PASSWORD is required.');

        foreach (Role::cases() as $role) {
            User::create(['username' => $role->value, 'role' => $role, 'password' => $password]);
        }
    }
}

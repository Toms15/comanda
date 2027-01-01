<?php

namespace App\Console\Commands;

use App\Enums\Role;
use App\Models\User;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

#[Signature('user:create {username : Nome utente per il login} {role : cashier, operator o admin}')]
#[Description('Crea un account chiedendo la password senza mostrarla')]
class CreateUser extends Command
{
    public const PASSWORD_RULES = ['password' => ['required', 'string', 'min:10', 'max:72', 'confirmed']];

    public const PASSWORD_MESSAGES = [
        'password.required' => 'La password è obbligatoria.',
        'password.min' => 'La password deve avere almeno :min caratteri.',
        'password.max' => 'La password può avere al massimo :max caratteri.',
        'password.confirmed' => 'Le due password non coincidono.',
    ];

    public function handle(): int
    {
        $validator = Validator::make([
            'username' => $this->argument('username'),
            'role' => $this->argument('role'),
            'password' => $this->secret('Password'),
            'password_confirmation' => $this->secret('Ripeti la password'),
        ], [
            'username' => ['required', 'string', 'max:255', 'unique:users'],
            'role' => ['required', Rule::enum(Role::class)],
            ...self::PASSWORD_RULES,
        ], [
            'username.required' => 'Il nome utente è obbligatorio.',
            'username.max' => 'Il nome utente può avere al massimo :max caratteri.',
            'username.unique' => 'Esiste già un account con questo nome utente.',
            'role' => 'Il ruolo deve essere cashier, operator o admin.',
            ...self::PASSWORD_MESSAGES,
        ]);

        if ($validator->fails()) {
            foreach ($validator->errors()->all() as $error) {
                $this->error($error);
            }

            return self::FAILURE;
        }

        $user = User::create($validator->safe()->only(['username', 'role', 'password']));

        $this->info("Account «{$user->username}» creato con ruolo {$user->role->value}.");

        return self::SUCCESS;
    }
}

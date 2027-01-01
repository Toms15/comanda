<?php

namespace App\Console\Commands;

use App\Models\User;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Validator;

/** A device with operations still to be sent only lets in the user who made them: a forgotten password must not keep them there. */
#[Signature('user:password {username : Nome utente}')]
#[Description('Cambia la password di un account chiedendola senza mostrarla')]
class ChangePassword extends Command
{
    public function handle(): int
    {
        $user = User::firstWhere('username', $this->argument('username'));
        if (! $user) {
            $this->error('Non esiste un account con questo nome utente.');

            return self::FAILURE;
        }

        $validator = Validator::make([
            'password' => $this->secret('Nuova password'),
            'password_confirmation' => $this->secret('Ripeti la password'),
        ], CreateUser::PASSWORD_RULES, CreateUser::PASSWORD_MESSAGES);
        if ($validator->fails()) {
            foreach ($validator->errors()->all() as $error) {
                $this->error($error);
            }

            return self::FAILURE;
        }

        $user->update($validator->safe()->only('password'));
        $this->info("Password di «{$user->username}» cambiata.");

        return self::SUCCESS;
    }
}

<?php

namespace Amea\Tests\Integration\Controller;

use Amea\Controller\RegistrationController;
use Amea\Core\Container;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class RegistrationControllerTest extends TestCase
{
    private \PDO $db;

    protected function setUp(): void
    {
        $_SESSION = [];
        $_POST = [];
        $_SERVER['REQUEST_METHOD'] = 'POST';
        $this->db = makeTestDb();
        Container::setDb($this->db);
    }

    protected function tearDown(): void
    {
        Container::reset();
        $_SESSION = [];
        $_POST = [];
    }

    #[DataProvider('invalidStagedEmailProvider')]
    public function testConfirmRejectsStaleSessionWithInvalidEmail(string $email): void
    {
        $controller = new class extends RegistrationController {
            public ?string $redirectedTo = null;

            protected function redirect(string $url): void
            {
                $this->redirectedTo = $url;
            }
        };

        $csrf = $_SESSION['csrf_token'];
        $_POST = ['csrf_token' => $csrf];
        $_SESSION['pending_registration'] = [
            'input' => ['email' => $email],
            'db_data' => [
                'last_name'       => 'Diallo',
                'first_name'      => 'Aïssatou',
                'gender'          => 'Féminin',
                'status'          => 'ETUDIANT',
                'phone'           => '771234567',
                'email'           => $email,
                'consent_privacy' => 1,
            ],
            'valid_pays_ids' => [],
        ];

        $controller->confirm();

        $this->assertSame('register.php', $controller->redirectedTo);
        $this->assertSame('Veuillez entrer une adresse email valide.', $_SESSION['form_errors']['email'] ?? null);
        $this->assertSame(0, (int)$this->db->query('SELECT COUNT(*) FROM students')->fetchColumn());
    }

    public static function invalidStagedEmailProvider(): array
    {
        return [
            'missing at-sign' => ['aissatouaeesgs.org'],
            'empty email'     => [''],
            'zero string'     => ['0'],
        ];
    }
}

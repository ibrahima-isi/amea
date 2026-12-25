<?php

namespace Amea\Tests\Integration\Service;

use Amea\Core\FileUploader;
use Amea\Repository\StudentRepository;
use Amea\Service\StudentService;
use Amea\Storage\LocalStorage;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class StudentServiceTest extends TestCase
{
    private \PDO $db;
    private StudentRepository $repo;
    private StudentService $service;
    private string $tempDir;

    protected function setUp(): void
    {
        $this->db = makeTestDb();
        $this->db->exec("CREATE TABLE countries (id INTEGER PRIMARY KEY AUTOINCREMENT, name_fr TEXT NOT NULL)");
        $this->db->exec("INSERT INTO countries (id, name_fr) VALUES (1, 'Guinée')");
        $this->repo = new StudentRepository($this->db);
        $this->tempDir = sys_get_temp_dir() . '/amea-student-service-' . bin2hex(random_bytes(4));
        mkdir($this->tempDir, 0755, true);
        $uploader = new FileUploader($this->tempDir, new LocalStorage($this->tempDir));
        $this->service = new StudentService($this->repo, $uploader);
    }

    protected function tearDown(): void
    {
        if (is_dir($this->tempDir)) {
            @rmdir($this->tempDir);
        }
    }

    private function basePayload(array $overrides = []): array
    {
        return array_merge([
            'last_name'       => 'Diallo',
            'first_name'      => 'Aïssatou',
            'gender'          => 'Féminin',
            'status'          => 'ETUDIANT',
            'phone'           => '771234567',
            'email'           => 'aissatou@aeesgs.org',
            'consent_privacy' => '1',
        ], $overrides);
    }

    #[DataProvider('invalidEmailProvider')]
    public function testRejectsInvalidEmailFormats(string $email): void
    {
        $this->assertFalse(StudentService::isValidEmail($email));

        $result = $this->service->sanitizeAndValidate($this->basePayload(['email' => $email]), []);

        $this->assertArrayHasKey('email', $result['errors']);
        $this->assertSame('Veuillez entrer une adresse email valide.', $result['errors']['email']);
    }

    public static function invalidEmailProvider(): array
    {
        return [
            'zero string'             => ['0'],
            'missing at-sign'         => ['aissatouaeesgs.org'],
            'missing domain'          => ['aissatou@'],
            'missing local part'      => ['@aeesgs.org'],
            'missing tld'             => ['aissatou@aeesgs'],
            'contains whitespace'     => ['aissatou diallo@aeesgs.org'],
            'contains newline'        => ["aissatou@aeesgs.org\nbcc:victim@aeesgs.org"],
            'exceeds 100 characters'  => [str_repeat('a', 90) . '@aeesgs.org'],
        ];
    }

    #[DataProvider('validEmailProvider')]
    public function testAcceptsValidEmailFormats(string $email): void
    {
        $this->assertTrue(StudentService::isValidEmail($email));

        $result = $this->service->sanitizeAndValidate($this->basePayload(['email' => $email]), []);

        $this->assertArrayNotHasKey('email', $result['errors']);
        $this->assertSame(trim($email), $result['db_data']['email']);
    }

    public static function validEmailProvider(): array
    {
        return [
            'standard domain'      => ['aissatou@aeesgs.org'],
            'surrounding spaces'   => ['  aissatou.diallo@example.invalid  '],
            'subdomain and plus'   => ['aissatou+2026@mail.aeesgs.org'],
        ];
    }

    public function testRejectsEmptyEmailAsRequired(): void
    {
        $result = $this->service->sanitizeAndValidate($this->basePayload(['email' => '   ']), []);

        $this->assertArrayHasKey('email', $result['errors']);
        $this->assertSame('Email is required.', $result['errors']['email']);
    }

    public function testRejectsDuplicateValidEmail(): void
    {
        $this->repo->save([
            'last_name'       => 'Diallo',
            'first_name'      => 'Aïssatou',
            'gender'          => 'Féminin',
            'status'          => 'ETUDIANT',
            'phone'           => '770000001',
            'email'           => 'aissatou@aeesgs.org',
            'consent_privacy' => 1,
        ]);

        $result = $this->service->sanitizeAndValidate($this->basePayload(['phone' => '770000002']), []);

        $this->assertArrayHasKey('email', $result['errors']);
        $this->assertSame('This email is already in use.', $result['errors']['email']);
    }
}

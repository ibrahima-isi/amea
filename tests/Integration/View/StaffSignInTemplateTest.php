<?php

namespace Amea\Tests\Integration\View;

use Amea\Core\View;
use DOMDocument;
use DOMXPath;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class StaffSignInTemplateTest extends TestCase
{
    private function render(string $template): array
    {
        $view = new View(dirname(__DIR__, 3));
        $html = $view->render($template, [
            'public_home_url' => 'https://public.example.invalid/',
            'public_register_url' => 'https://public.example.invalid/register.php',
            'public_logo_available' => true,
            'csrf_token' => 'synthetic-csrf-token',
            'token' => 'synthetic-reset-token',
        ]);
        $document = new DOMDocument();
        @$document->loadHTML($html);

        return [$html, new DOMXPath($document)];
    }

    public function testSignInRetainsTheStagingIllustrationAndWorkingForm(): void
    {
        [$html, $xpath] = $this->render('auth/login.html.twig');

        $this->assertSame(1, $xpath->query('//div[@class="landing-laptop" and @aria-hidden="true"]')->length);
        $this->assertSame(1, $xpath->query('//main')->length);
        $this->assertSame(1, $xpath->query('//form[@method="POST" and @action="login.php"]')->length);
        $this->assertSame(1, $xpath->query('//input[@name="csrf_token" and @value="synthetic-csrf-token"]')->length);
        foreach (['username' => 'username', 'password' => 'current-password'] as $name => $autocomplete) {
            $this->assertSame(1, $xpath->query('//input[@id="' . $name . '" and @name="' . $name . '" and @autocomplete="' . $autocomplete . '" and @required]')->length);
            $this->assertSame(1, $xpath->query('//label[@for="' . $name . '"]')->length);
        }
        $this->assertSame(2, $xpath->query('//a[@href="#username"]')->length);
        $this->assertSame(1, $xpath->query('//a[@href="forgot-password.php"]')->length);
        $this->assertSame(1, $xpath->query('//footer//a[@href="https://public.example.invalid/register.php"]')->length);
        $this->assertSame(1, $xpath->query('//button[contains(@class,"theme-switcher")]')->length);
        $this->assertStringContainsString('/assets/css/staff-landing.css?v=', $html);
        $this->assertStringContainsString('/assets/css/landing-chrome.css?v=', $html);
        $this->assertStringContainsString('family=Manrope', $html);
    }

    #[DataProvider('recoveryTemplates')]
    public function testRecoveryKeepsItsSharedLayoutAndForm(string $template, string $action): void
    {
        [$html, $xpath] = $this->render($template);

        $this->assertSame(1, $xpath->query('//main')->length);
        $this->assertSame(1, $xpath->query('//form[@method="POST" and @action="' . $action . '"]')->length);
        $this->assertSame(1, $xpath->query('//input[@name="csrf_token" and @value="synthetic-csrf-token"]')->length);
        $this->assertStringContainsString('/assets/css/staff-login.css?v=', $html);
        $this->assertStringContainsString('/assets/css/inter.css?v=', $html);
        $this->assertStringNotContainsString('staff-landing.css', $html);
        $this->assertStringNotContainsString('landing-laptop', $html);
    }

    public static function recoveryTemplates(): array
    {
        return [
            ['forgot-password.html.twig', 'forgot-password.php'],
            ['reset-password.html.twig', 'reset-password.php'],
        ];
    }
}

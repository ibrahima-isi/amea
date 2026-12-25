<?php

namespace Amea\Controller;

use Amea\Cache\HttpCache;
use Amea\Model\Student;
use Amea\Repository\StudentRepository;
use Amea\Service\EmailService;
use Amea\Service\StudentService;
use Amea\Core\FileUploader;

class RegistrationController extends BaseController
{
    /** Uploads are staged here until the registration is confirmed. */
    private const PENDING_DIR = 'uploads/students/pending';

    private StudentRepository $studentRepo;
    private EmailService $emailService;
    private FileUploader $fileUploader;
    private StudentService $studentService;

    public function __construct()
    {
        parent::__construct();
        $this->studentRepo = new StudentRepository(\Amea\Core\Container::db());

        // Setup EmailService
        $projectRoot = __DIR__ . '/../../';
        $this->emailService = new EmailService(
            $_ENV['MAIL_USER'] ?? '',
            $_ENV['MAIL_PASS'] ?? '',
            'noreply@aeesgs.org',
            'AEESGS Platform',
            $this->view
        );
        $this->fileUploader = new FileUploader($projectRoot, \Amea\Core\Container::storage());
        $this->studentService = new StudentService($this->studentRepo, $this->fileUploader);
    }

    public function showForm(): void
    {
        // Prefill order: a just-failed submit (form_data) wins; otherwise the
        // staged registration the user is coming back to edit (pending_registration).
        $pending  = $_SESSION['pending_registration'] ?? null;
        $formData = $_SESSION['form_data'] ?? ($pending['input'] ?? []);
        $errors   = $_SESSION['form_errors'] ?? [];
        unset($_SESSION['form_data'], $_SESSION['form_errors']);

        $this->render('register.html.twig', [
            'formData' => $formData,
            'errors'   => $errors,
            'schools'  => $this->studentRepo->getDistinctInstitutions(),
            'study_fields' => $this->studentRepo->getDistinctStudyFields(),
            'study_levels'  => $this->studentRepo->getDistinctStudyLevels(),
            'locations' => $this->studentRepo->getLocations(),
            'register_active' => true,
        ]);
    }

    public function register(): void
    {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
            $this->redirect('register.php');
            return;
        }

        if (!$this->csrf->verify($_POST['csrf_token'] ?? '')) {
            $this->flash->add('error', 'La session a expiré. Veuillez réessayer.');
            $this->redirect('register.php');
            return;
        }

        // Uploads are staged into PENDING_DIR; nothing is written to the database
        // until the user confirms on the review page.
        $data = $this->studentService->sanitizeAndValidate($_POST, $_FILES, null, self::PENDING_DIR);

        if (!empty($data['errors'])) {
            $_SESSION['form_data']   = $data['input'];
            $_SESSION['form_errors'] = $data['errors'];
            if ($data['storage_error']) {
                http_response_code(503);
                $this->showForm();
            }
            else { $this->redirect('register.php'); }
            return;
        }

        $dbData = $data['db_data'];

        // Across edits, keep the previously staged file when no new one is uploaded,
        // and retain superseded staging until age-based pending cleanup.
        $previous = $_SESSION['pending_registration']['db_data'] ?? [];
        $dbData['identity_document'] = $this->reconcileStagedFile(
            $dbData['identity_document'], $previous['identity_document'] ?? null
        );
        $dbData['cv_path'] = $this->reconcileStagedFile(
            $dbData['cv_path'], $previous['cv_path'] ?? null
        );

        $_SESSION['pending_registration'] = [
            'input'          => $data['input'],
            'db_data'        => $dbData,
            'valid_pays_ids' => $data['valid_pays_ids'],
        ];

        $this->redirect('registration-details.php');
    }

    public function review(): void
    {
        $pending = $_SESSION['pending_registration'] ?? null;
        if (!$pending || empty($pending['db_data'])) {
            $this->redirect('register.php');
            return;
        }

        // Transient model built from the staged data — not persisted.
        $student = Student::fromRow($pending['db_data']);

        $this->render('registration-details.html.twig', [
            'student' => $student,
        ]);
    }

    /**
     * Preview only files staged by this browser's pending registration.
     * Does not require an account; possession of the active registration session
     * is the authorization boundary.
     */
    public function preview(): void
    {
        $type = (string)($_GET['type'] ?? '');
        if (!in_array($type, ['identite', 'cv'], true)) {
            http_response_code(400);
            return;
        }

        $pending = $_SESSION['pending_registration']['db_data'] ?? [];
        $relative = $type === 'identite'
            ? ($pending['identity_document'] ?? null)
            : ($pending['cv_path'] ?? null);

        if (!is_string($relative) || $relative === '') {
            http_response_code(404);
            return;
        }

        if (!str_starts_with($relative, self::PENDING_DIR . '/')) {
            http_response_code(404);
            return;
        }
        try {
            $reader = new \Amea\Service\MemberDocumentService(\Amea\Core\Container::storage());
            $document = $reader->open($relative, ['image/jpeg', 'image/png', 'application/pdf']);
        } catch (\OutOfBoundsException) {
            http_response_code(404);
            return;
        } catch (\UnexpectedValueException) {
            http_response_code(415);
            return;
        } catch (\Amea\Storage\StorageException $error) {
            error_log($error->getMessage());
            http_response_code(503);
            return;
        }
        header('Content-Type: ' . $document['mime']);
        header('Content-Disposition: inline');
        header('Content-Length: ' . $document['size']);
        HttpCache::sendNoStore(true);
        header('X-Content-Type-Options: nosniff');
        fpassthru($document['stream']);
        fclose($document['stream']);
    }

    public function confirm(): void
    {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
            $this->redirect('registration-details.php');
            return;
        }

        $pending = $_SESSION['pending_registration'] ?? null;
        if (!$pending || empty($pending['db_data'])) {
            $this->redirect('register.php');
            return;
        }

        if (!$this->csrf->verify($_POST['csrf_token'] ?? '')) {
            $this->flash->add('error', 'La session a expiré.');
            $this->redirect('registration-details.php');
            return;
        }

        $dbData = $pending['db_data'];

        // Final email & uniqueness guards: protect against stale staged sessions
        // or another registration taking the same email/phone before confirm.
        if (empty($dbData['email']) || !StudentService::isValidEmail((string)$dbData['email'])) {
            $_SESSION['form_errors'] = ['email' => 'Veuillez entrer une adresse email valide.'];
            $this->flash->add('error', 'Veuillez entrer une adresse email valide.');
            $this->redirect('register.php');
            return;
        }
        if ($this->studentRepo->existsByEmail($dbData['email'])) {
            $_SESSION['form_errors'] = ['email' => 'Cet email est déjà utilisé.'];
            $this->flash->add('error', 'Cet email est déjà utilisé. Veuillez corriger vos informations.');
            $this->redirect('register.php');
            return;
        }
        if (!empty($dbData['phone']) && $this->studentRepo->existsByPhone($dbData['phone'])) {
            $_SESSION['form_errors'] = ['phone' => 'Ce numéro de téléphone est déjà utilisé.'];
            $this->flash->add('error', 'Ce numéro de téléphone est déjà utilisé. Veuillez corriger vos informations.');
            $this->redirect('register.php');
            return;
        }

        $dbData['kyc_status'] = 'UNDER_REVIEW';
        try {
            $lifecycle = \Amea\Core\Container::fileLifecycle();
            $id = $lifecycle->saveMember($dbData, $pending['valid_pays_ids'] ?? []);
        } catch (\Throwable $error) {
            error_log('[Registration] ' . $error->getMessage());
            http_response_code(503);
            $this->flash->add('error', 'Impossible de conserver votre dossier. Veuillez réessayer.');
            $this->review();
            return;
        }

        try {
            $lifecycle->retryDeletions(20);
        } catch (\Throwable $error) {
            // The reference commit succeeded. Durable intents remain retryable.
            error_log('[Member cleanup] ' . $error->getMessage());
        }

        $student = $this->studentRepo->findById($id);
        if ($student && $student->getEmail()) {
            $this->emailService->sendFromTemplate(
                $student->getEmail(),
                'Dossier d\'inscription reçu – AEESGS',
                'emails/registration-received.html',
                ['student' => $student]
            );
        }

        unset($_SESSION['pending_registration']);
        $this->flash->add('success', 'Votre dossier est maintenant en cours de révision. Vous recevrez un email prochainement.');
        $this->redirect('/');
    }

    /**
     * Decide which staged file path to keep after a (re)submission:
     * a freshly uploaded file replaces the session reference;
     * no new upload keeps whatever was staged before.
     */
    private function reconcileStagedFile(?string $new, ?string $previous): ?string
    {
        if ($new !== null) {
            // Session persistence and PDO have separate commits. Retain superseded
            // staging for age-based pending cleanup after the session is durable.
            return $new;
        }
        return $previous;
    }
}

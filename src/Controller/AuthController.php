<?php

namespace Amea\Controller;

use Amea\Core\StaffNavigation;

class AuthController extends BaseController
{
    public function __construct()
    {
        // Read flash messages when rendering, after the login attempt sets them.
        parent::__construct(deferView: true);
    }

    public function login(): void
    {
        $staffApplication = defined('AMEA_APP') && AMEA_APP === 'staff';
        if ($staffApplication && array_key_exists('return_to', $_GET)) {
            $requested = $_GET['return_to'];
            $target = is_string($requested) ? StaffNavigation::localTarget($requested) : null;
            $this->session->remove('staff_return_to');
            if ($target !== null) {
                $this->session->set('staff_return_to', $target);
            }
        }
        if ($this->session->isLoggedIn()) {
            $this->redirect($staffApplication ? StaffNavigation::loginDestination($this->session) : 'dashboard.php');
        }

        if ($_SERVER['REQUEST_METHOD'] === 'POST') {
            if (!$this->csrf->verify($_POST['csrf_token'] ?? '')) {
                $this->flash->set('error', 'La session a expiré. Veuillez réessayer.');
                $this->redirect('login.php');
                return;
            }

            $username = $_POST['username'] ?? '';
            $password = $_POST['password'] ?? '';

            if ($this->auth->attempt($username, $password)) {
                $this->redirect($staffApplication ? StaffNavigation::loginDestination($this->session) : 'dashboard.php');
            } else {
                $this->flash->set('error', 'Identifiants invalides.');
            }
        }

        $this->render('auth/login.html.twig');
    }

    public function logout(): void
    {
        $this->auth->logout();
        $this->redirect('login.php');
    }
}

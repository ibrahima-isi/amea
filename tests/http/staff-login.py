#!/usr/bin/env python3
"""Sign-in design and authentication contracts on disposable synthetic data."""
from html.parser import HTMLParser
from harness import check, client, disposable_apps


class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = []

    def handle_starttag(self, tag, attributes):
        attributes = dict(attributes)
        path = attributes.get('src') or attributes.get('href', '')
        if tag in ('link', 'script', 'img') and path.startswith('/assets/'):
            self.paths.append(path)


with disposable_apps('public', 'staff') as (public, staff):
    browser = client()
    status, headers, body = staff.request(browser, '/login.php')
    check(status == 200 and b'class="staff-auth staff-landing"' in body,
          'staff login renders the staging layout')
    check(b'class="landing-laptop" aria-hidden="true"' in body
          and body.count(b'<form ') == 1 and body.count(b'<main ') == 1,
          'decorative preview accompanies a single working login form')
    check(headers.get('Cache-Control') == 'private, no-store', 'login remains private and uncached')
    assets = Assets()
    assets.feed(body.decode())
    for path in sorted(set(assets.paths)):
        check(staff.request(browser, path)[0] == 200, 'login asset available: ' + path.split('?')[0])

    status, headers, _ = staff.request(browser, '/login.php', {
        'csrf_token': 'invalid', 'username': 'fixture-admin', 'password': 'fixture-password',
    })
    check(status == 302 and headers.get('Location') == 'login.php', 'login rejects invalid CSRF')
    token = staff.csrf(browser, '/login.php')
    status, _, rejected = staff.request(browser, '/login.php', {
        'csrf_token': token, 'username': 'fixture-admin', 'password': 'wrong-password',
    })
    check(status == 200 and b'Identifiants invalides.' in rejected, 'login rejects invalid credentials')
    check(status == 200 and b'id="flash-data"' in rejected
          and b'app-alerts.js' in rejected and b'landing-laptop' in rejected,
          'failed login retains its feedback and restored design')
    token = staff.csrf(browser, '/login.php')
    status, headers, _ = staff.request(browser, '/login.php', {
        'csrf_token': token, 'username': 'fixture-admin', 'password': 'fixture-password',
    })
    check(status == 302 and headers.get('Location') == 'dashboard.php', 'valid credentials reach staff dashboard')
    check(staff.request(browser, '/dashboard.php')[0] == 200, 'authenticated dashboard remains accessible')
    check(staff.request(browser, '/logout.php')[0] == 302, 'staff can log out')
    status, headers, _ = staff.request(browser, '/dashboard.php')
    check(status == 302 and 'login.php' in headers.get('Location', ''), 'logout restores the authentication boundary')

    returning = client()
    token = staff.csrf(returning, '/login.php?return_to=%2Fstudents.php%3Fsearch%3DFixture')
    status, headers, _ = staff.request(returning, '/login.php', {
        'csrf_token': token, 'username': 'fixture-admin', 'password': 'fixture-password',
    })
    check(status == 302 and headers.get('Location') == '/students.php?search=Fixture',
          'login preserves a vetted staff return destination')

    status, _, recovery = staff.request(client(), '/forgot-password.php')
    check(status == 200 and b'staff-auth-panel' in recovery and b'staff-login.css' in recovery
          and b'staff-landing.css' not in recovery, 'password recovery retains its shared layout')
    check(public.request(client(), '/login.php')[0] == 404, 'staff login stays unavailable on the public origin')

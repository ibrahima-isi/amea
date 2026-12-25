/** Shared student-form script boundary tests (register & edit-student). */
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const source = readFileSync(new URL('../../assets/js/student-form.js', import.meta.url), 'utf8');

function makeField({value = '', initialFeedback = ''} = {}) {
    const classes = new Set();
    const listeners = new Map();
    let customValidity = '';
    let focused = false;
    const labelAsterisk = {textContent: '*'};
    const feedbackDiv = {textContent: initialFeedback};
    const parentElement = {
        querySelector(selector) {
            if (selector === '.text-danger') return labelAsterisk;
            if (selector === 'div.text-danger') return feedbackDiv;
            return null;
        },
    };
    return {
        value,
        validity: {typeMismatch: false},
        parentElement,
        classList: {
            add: c => classes.add(c),
            remove: c => classes.delete(c),
            contains: c => classes.has(c),
        },
        setCustomValidity: msg => { customValidity = msg; },
        getCustomValidity: () => customValidity,
        focus: () => { focused = true; },
        wasFocused: () => focused,
        addEventListener: (event, fn) => listeners.set(event, fn),
        trigger: event => listeners.get(event)?.(),
        labelAsterisk,
        feedbackDiv,
    };
}

function mountForm({formId = 'registrationForm', status = 'ETUDIANT', email = 'aissatou@aeesgs.org', initialEmailFeedback = ''} = {}) {
    const statusField = makeField({value: status});
    const emailField = makeField({value: email, initialFeedback: initialEmailFeedback});
    const formListeners = new Map();
    const form = {addEventListener: (event, fn) => formListeners.set(event, fn)};
    const alerts = [];
    let ready;

    const elements = new Map([
        [formId, form],
        ['status', statusField],
        ['email', emailField],
    ]);

    const context = {
        Swal: {fire: payload => alerts.push(payload)},
        document: {
            addEventListener: (_, fn) => { ready = fn; },
            getElementById: id => elements.get(id) ?? null,
            querySelector: () => null,
            querySelectorAll: () => [],
        },
    };

    vm.runInNewContext(source, context);
    ready();

    return {
        statusField,
        emailField,
        alerts,
        submit() {
            let prevented = false;
            formListeners.get('submit')?.({preventDefault() { prevented = true; }});
            return prevented;
        },
    };
}

test('rejects invalid emails on both registration and edit forms without overwriting label asterisk', () => {
    const invalidEmails = [
        'aissatouaeesgs.org',
        'aissatou@',
        '@aeesgs.org',
        'aissatou@aeesgs',
        'a@b..c',
        'a@b.c.',
        'a@b.-c.com',
        'a@b.123',
        '.aissatou@aeesgs.org',
        'aissatou..diallo@aeesgs.org',
        'aissatou diallo@aeesgs.org',
        `${'a'.repeat(90)}@aeesgs.org`,
    ];

    for (const formId of ['registrationForm', 'editStudentForm']) {
        for (const email of invalidEmails) {
            const view = mountForm({formId, email});
            assert.equal(view.submit(), true, `${formId} should reject ${email}`);
            assert.equal(view.emailField.classList.contains('is-invalid'), true);
            assert.equal(view.emailField.feedbackDiv.textContent, 'Veuillez entrer une adresse email valide.');
            assert.equal(view.emailField.labelAsterisk.textContent, '*');
            assert.equal(view.emailField.wasFocused(), true);
            assert.equal(view.alerts.length, 1);
        }
    }
});

test('accepts valid emails and clears prior server error without touching label asterisk', () => {
    for (const email of ['aissatou@aeesgs.org', '  aissatou+2026@mail.aeesgs.org  ', 'member@example.invalid']) {
        const view = mountForm({email, initialEmailFeedback: 'Veuillez entrer une adresse email valide.'});
        assert.equal(view.submit(), false, `should accept ${email}`);
        assert.equal(view.emailField.classList.contains('is-invalid'), false);
        assert.equal(view.emailField.feedbackDiv.textContent, '');
        assert.equal(view.emailField.labelAsterisk.textContent, '*');
        assert.equal(view.alerts.length, 0);
    }
});

test('rejects empty email with required message and clears error on valid input', () => {
    const view = mountForm({email: '   '});
    assert.equal(view.submit(), true);
    assert.equal(view.emailField.feedbackDiv.textContent, "L'adresse email est obligatoire.");
    assert.equal(view.emailField.labelAsterisk.textContent, '*');

    view.emailField.value = 'aissatou@aeesgs.org';
    view.emailField.trigger('input');
    assert.equal(view.emailField.classList.contains('is-invalid'), false);
    assert.equal(view.emailField.feedbackDiv.textContent, '');
    assert.equal(view.emailField.labelAsterisk.textContent, '*');
});

test('validates required status using div.text-danger and clears on change', () => {
    const view = mountForm({status: ''});
    assert.equal(view.submit(), true);
    assert.equal(view.statusField.classList.contains('is-invalid'), true);
    assert.equal(view.statusField.feedbackDiv.textContent, 'Veuillez sélectionner votre statut.');
    assert.equal(view.statusField.labelAsterisk.textContent, '*');

    view.statusField.value = 'ETUDIANT';
    view.statusField.trigger('change');
    assert.equal(view.statusField.classList.contains('is-invalid'), false);
    assert.equal(view.statusField.feedbackDiv.textContent, '');
    assert.equal(view.statusField.labelAsterisk.textContent, '*');
});

test('blur validates non-empty invalid email inline without modal or refocus, and ignores empty blur', () => {
    const emptyView = mountForm({email: '   '});
    emptyView.emailField.trigger('blur');
    assert.equal(emptyView.emailField.classList.contains('is-invalid'), false);
    assert.equal(emptyView.emailField.feedbackDiv.textContent, '');
    assert.equal(emptyView.alerts.length, 0);

    const invalidView = mountForm({email: 'aissatouaeesgs.org'});
    invalidView.emailField.trigger('blur');
    assert.equal(invalidView.emailField.classList.contains('is-invalid'), true);
    assert.equal(invalidView.emailField.feedbackDiv.textContent, 'Veuillez entrer une adresse email valide.');
    assert.equal(invalidView.emailField.labelAsterisk.textContent, '*');
    assert.equal(invalidView.emailField.wasFocused(), false);
    assert.equal(invalidView.alerts.length, 0);

    invalidView.emailField.value = 'aissatou@aeesgs.org';
    invalidView.emailField.trigger('blur');
    assert.equal(invalidView.emailField.classList.contains('is-invalid'), false);
    assert.equal(invalidView.emailField.feedbackDiv.textContent, '');
    assert.equal(invalidView.emailField.labelAsterisk.textContent, '*');
});

test('input does not mark invalid before first error and respects browser typeMismatch', () => {
    const view = mountForm({email: 'aissatou'});
    view.emailField.trigger('input');
    assert.equal(view.emailField.classList.contains('is-invalid'), false);
    assert.equal(view.emailField.feedbackDiv.textContent, '');

    view.emailField.value = 'aissatou@aeesgs.org';
    view.emailField.validity.typeMismatch = true;
    assert.equal(view.submit(), true);
    assert.equal(view.emailField.classList.contains('is-invalid'), true);
    assert.equal(view.emailField.feedbackDiv.textContent, 'Veuillez entrer une adresse email valide.');
});

test('tagify change clears nationalities error via setFieldError without touching label asterisk', async () => {
    const nationalitiesField = makeField({initialFeedback: 'Nationality is required.'});
    nationalitiesField.classList.add('is-invalid');
    nationalitiesField.setCustomValidity('Nationality is required.');
    const scopeClasses = new Set(['is-invalid']);
    let onChange;
    let ready;

    class FakeTagify {
        constructor() {
            this.value = [];
            this.DOM = {
                scope: {
                    classList: {
                        add: c => scopeClasses.add(c),
                        remove: c => scopeClasses.delete(c),
                        contains: c => scopeClasses.has(c),
                    },
                },
            };
        }
        addTags(tags) { this.value.push(...tags); }
        on(event, fn) { if (event === 'change') onChange = fn; }
    }

    const context = {
        Tagify: FakeTagify,
        fetch: () => Promise.resolve({json: () => Promise.resolve(['Guinée', 'Sénégal'])}),
        document: {
            addEventListener: (_, fn) => { ready = fn; },
            getElementById: () => null,
            querySelector: sel => (sel === 'input[name="nationalities"]' ? nationalitiesField : null),
            querySelectorAll: () => [],
        },
    };

    vm.runInNewContext(source, context);
    ready();
    await new Promise(resolve => setImmediate(resolve));

    onChange();
    assert.equal(nationalitiesField.classList.contains('is-invalid'), false);
    assert.equal(scopeClasses.has('is-invalid'), false);
    assert.equal(nationalitiesField.getCustomValidity(), '');
    assert.equal(nationalitiesField.feedbackDiv.textContent, '');
    assert.equal(nationalitiesField.labelAsterisk.textContent, '*');
});

test('register and edit-student templates load shared student-form.js and pair div.text-danger in each field container', () => {
    for (const relPath of ['../../templates/register.html.twig', '../../templates/admin/pages/edit-student.html.twig']) {
        const html = readFileSync(new URL(relPath, import.meta.url), 'utf8');
        assert.match(html, /assets\/js\/student-form\.js/, `${relPath} should load student-form.js`);

        const fieldColumns = html.split(/(?=<div class="col-md-)/);
        for (const [id, label] of [
            ['email', 'Email'],
            ['status', 'Statut'],
            ['nationalities', 'Nationalité'],
        ]) {
            const container = fieldColumns.find(block => block.includes(`id="${id}"`));
            assert.ok(container, `${relPath} should have a .col-md-* container for #${id}`);
            assert.match(container, new RegExp(`for="${id}"[^>]*>${label}\\s*<span class="text-danger">\\*<\\/span><\\/label>`));
            assert.match(container, /<div class="text-danger">/);
            if (id === 'email') {
                assert.match(container, /maxlength="100"/);
            }
        }
    }
});

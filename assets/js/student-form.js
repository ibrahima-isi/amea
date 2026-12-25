document.addEventListener("DOMContentLoaded", function () {
  function setFieldError(field, message, visualTarget = field) {
    if (!field) {
      return;
    }
    const feedback = field.parentElement?.querySelector("div.text-danger");
    if (message) {
      field.classList.add("is-invalid");
      if (visualTarget && visualTarget !== field) {
        visualTarget.classList.add("is-invalid");
      }
      field.setCustomValidity(message);
      if (feedback) {
        feedback.textContent = message;
      }
    } else {
      field.classList.remove("is-invalid");
      if (visualTarget && visualTarget !== field) {
        visualTarget.classList.remove("is-invalid");
      }
      field.setCustomValidity("");
      if (feedback) {
        feedback.textContent = "";
      }
    }
  }

  // === Flatpickr initialization for the birth date ===
  const birthDateInput = document.getElementById("birth_date");
  if (birthDateInput && typeof flatpickr === "function") {
    flatpickr(birthDateInput, {
      locale: "fr",
      dateFormat: "Y-m-d", // The format that will be submitted with the form
      altInput: true, // Show user-friendly date
      altFormat: "j F, Y", // How the user-friendly date will look
      maxDate: birthDateInput.dataset.maxDate || new Date(), // Set maxDate from data attribute, or today if not found
    });
  }

  // === Tagify Initialization for Nationalities ===
  const nationalitiesInput = document.querySelector('input[name="nationalities"]');
  if (nationalitiesInput && typeof fetch === "function") {
    fetch("assets/json/countries.json")
      .then((response) => response.json())
      .then((countries) => {
        const tagify = new Tagify(nationalitiesInput, {
          whitelist: countries,
          enforceWhitelist: true, // Prevent custom inputs
          maxTags: 5,
          dropdown: {
            maxItems: 20,
            classname: "tags-look",
            enabled: 0,
            closeOnSelect: false,
          },
          hooks: {
            // Prevent removing the mandatory 'Guinée' tag from the UI
            beforeRemoveTag: function (tags) {
              try {
                const tagItem = tags && tags[0];
                const tagData = (tagItem && (tagItem.data || tagItem)) || {};
                const val = (tagData.value || "").toString().toLowerCase();
                if (val === "guinée" || val === "guinee" || val === "guinea") {
                  return Promise.reject();
                }
              } catch (err) {}
              return Promise.resolve();
            },
          },
        });

        // Prepopulate the read-only Guinea tag if it is not already present
        const existing =
          tagify.value &&
          tagify.value.map(function (t) {
            return (t.value || "").toLowerCase();
          });
        if (!existing || existing.indexOf("guinée") === -1) {
          tagify.addTags([{ value: "Guinée", readonly: true }], true);
        }

        // Clear error on change
        tagify.on("change", function () {
          if (tagify.value.length > 0) {
            setFieldError(nationalitiesInput, "", tagify.DOM.scope);
          }
        });
      });
  }

  // === "Autre" select fields ===
  const otherFieldMappings = [
    ["institution", "other_institution_wrapper", "other_institution"],
    ["study_field", "other_study_field_wrapper", "other_study_field"],
    ["study_level", "other_study_level_wrapper", "other_study_level"],
    ["residence", "other_residence_wrapper", "other_residence"],
  ];

  function toggleOtherField(selectElement, otherDiv, otherInput) {
    if (selectElement.value === "Autre") {
      otherDiv.style.display = "block";
      otherInput.required = selectElement.required;
    } else {
      otherDiv.style.display = "none";
      otherInput.required = false;
      otherInput.value = "";
    }
  }

  otherFieldMappings.forEach(([selectId, wrapperId, inputId]) => {
    const selectEl = document.getElementById(selectId);
    const wrapperEl = document.getElementById(wrapperId);
    const inputEl = document.getElementById(inputId);
    if (selectEl && wrapperEl && inputEl) {
      selectEl.addEventListener("change", () =>
        toggleOtherField(selectEl, wrapperEl, inputEl),
      );
      toggleOtherField(selectEl, wrapperEl, inputEl);
    }
  });

  // === Shared validation ===
  const studentForm =
    document.getElementById("registrationForm") ||
    document.getElementById("editStudentForm");
  const statusSelect = document.getElementById("status");
  const emailInput = document.getElementById("email");

  // Mirrors standard DNS-based addresses accepted by StudentService::isValidEmail()
  // (server-side FILTER_VALIDATE_EMAIL remains authoritative).
  function isValidEmailAddress(value, maxLength = 100) {
    if (!value || value.length > maxLength || /[\r\n\s]/.test(value)) {
      return false;
    }

    const atIndex = value.indexOf("@");
    if (atIndex <= 0 || atIndex !== value.lastIndexOf("@")) {
      return false;
    }

    const local = value.slice(0, atIndex);
    const domain = value.slice(atIndex + 1);
    if (local.length > 64 || domain.length === 0 || domain.length > 253) {
      return false;
    }
    if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
      return false;
    }
    if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) {
      return false;
    }

    const labels = domain.split(".");
    if (labels.length < 2) {
      return false;
    }
    const labelPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
    if (!labels.every((label) => labelPattern.test(label))) {
      return false;
    }
    return /^[A-Za-z]/.test(labels[labels.length - 1]);
  }

  function reportFieldError(field, message, showAlert) {
    setFieldError(field, message);

    if (showAlert && typeof Swal !== "undefined") {
      Swal.fire({
        icon: "error",
        title: "Erreur de validation",
        text: message,
      });
    }

    if (showAlert && field) {
      field.focus();
    }
  }

  function validateRequiredStatus(showAlert) {
    if (!statusSelect || statusSelect.value.trim() !== "") {
      setFieldError(statusSelect, "");
      return true;
    }

    reportFieldError(statusSelect, "Veuillez sélectionner votre statut.", showAlert);
    return false;
  }

  function validateEmail(showAlert) {
    if (!emailInput) {
      return true;
    }

    const maxLength = emailInput.maxLength > 0 ? emailInput.maxLength : 100;
    const value = emailInput.value.trim();
    if (isValidEmailAddress(value, maxLength) && !emailInput.validity?.typeMismatch) {
      setFieldError(emailInput, "");
      return true;
    }

    const message =
      value === ""
        ? "L'adresse email est obligatoire."
        : "Veuillez entrer une adresse email valide.";
    reportFieldError(emailInput, message, showAlert);
    return false;
  }

  if (statusSelect) {
    statusSelect.addEventListener("change", () => validateRequiredStatus(false));
  }

  if (emailInput) {
    emailInput.addEventListener("input", () => {
      if (emailInput.classList.contains("is-invalid")) {
        validateEmail(false);
      }
    });
    emailInput.addEventListener("blur", () => {
      if (emailInput.value.trim() !== "") {
        validateEmail(false);
      }
    });
  }

  if (studentForm) {
    studentForm.addEventListener("submit", function (event) {
      if (!validateRequiredStatus(true) || !validateEmail(true)) {
        event.preventDefault();
      }
    });
  }

  // === Collapsible optional sections ===
  const sectionToggles = document.querySelectorAll(
    ".registration-section-toggle",
  );

  function panelHasUserData(panel) {
    return Array.from(panel.querySelectorAll("input, select, textarea")).some(
      (field) => {
        if (field.type === "file" || field.type === "hidden") {
          return false;
        }

        if (field.type === "checkbox" || field.type === "radio") {
          return field.checked;
        }

        return field.value.trim() !== "";
      },
    );
  }

  function panelHasErrors(panel) {
    return (
      panel.querySelector(".is-invalid, .text-danger:not(:empty)") !== null
    );
  }

  function setSectionState(toggle, panel, expanded, animate = true) {
    const label = toggle.querySelector(".registration-toggle-label");
    const startHeight = `${panel.scrollHeight}px`;

    toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    panel.setAttribute("aria-hidden", expanded ? "false" : "true");
    panel.inert = !expanded;
    if (label) {
      label.textContent = expanded ? "Replier" : "Déplier";
    }

    if (!animate) {
      panel.classList.toggle("is-open", expanded);
      panel.style.height = expanded ? "auto" : "0px";
      return;
    }

    panel.style.height = expanded ? "0px" : startHeight;
    panel.classList.toggle("is-open", expanded);

    requestAnimationFrame(() => {
      panel.style.height = expanded ? `${panel.scrollHeight}px` : "0px";
    });

    const onTransitionEnd = (event) => {
      if (event.propertyName !== "height") {
        return;
      }

      if (expanded) {
        panel.style.height = "auto";
      }
      panel.removeEventListener("transitionend", onTransitionEnd);
    };
    panel.addEventListener("transitionend", onTransitionEnd);
  }

  sectionToggles.forEach((toggle) => {
    const panel = document.getElementById(toggle.getAttribute("aria-controls"));
    if (!panel) {
      return;
    }

    const shouldOpen = panelHasUserData(panel) || panelHasErrors(panel);
    setSectionState(toggle, panel, shouldOpen, false);

    toggle.addEventListener("click", () => {
      const expanded = toggle.getAttribute("aria-expanded") === "true";
      setSectionState(toggle, panel, !expanded);
    });
  });
});

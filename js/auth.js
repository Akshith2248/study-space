/**
 * StudySpace – Login & Signup Controller (works over both file:// and http://)
 */

document.addEventListener("DOMContentLoaded", async () => {
  const {
    getActiveUser,
    isFirebaseMode,
    loginStudent,
    signUpStudent
  } = window.StudySpace.Data;

  const modeIndicator = document.getElementById("authModeIndicator");
  modeIndicator.textContent = isFirebaseMode()
    ? "Connected to Firebase Authentication & Cloud Firestore"
    : "Local Workspace Mode (Saves directly in your browser)";

  const active = await getActiveUser().catch(() => null);
  if (active) {
    window.location.replace("index.html");
    return;
  }

  const tabSignIn = document.getElementById("tabSignIn");
  const tabSignUp = document.getElementById("tabSignUp");
  const signInForm = document.getElementById("signInForm");
  const signUpForm = document.getElementById("signUpForm");
  const authAlert = document.getElementById("authAlert");
  const eduSelect = document.getElementById("regEducationType");
  const btechFields = document.getElementById("btechFields");

  function showAlert(msg) {
    authAlert.textContent = msg;
    authAlert.classList.add("show");
  }

  function clearAlert() {
    authAlert.textContent = "";
    authAlert.classList.remove("show");
  }

  function switchTab(mode) {
    clearAlert();
    document.querySelectorAll(".form-error").forEach((el) => el.classList.remove("show"));
    const isIn = mode === "signin";
    tabSignIn.classList.toggle("active", isIn);
    tabSignUp.classList.toggle("active", !isIn);
    signInForm.style.display = isIn ? "block" : "none";
    signUpForm.style.display = isIn ? "none" : "block";
  }

  tabSignIn.addEventListener("click", () => switchTab("signin"));
  tabSignUp.addEventListener("click", () => switchTab("signup"));

  eduSelect.addEventListener("change", () => {
    btechFields.style.display = eduSelect.value === "B.Tech" ? "block" : "none";
  });

  if (!isFirebaseMode()) {
    try {
      const existing = JSON.parse(localStorage.getItem("studyspace_v2_users") || "[]");
      if (!existing.length) switchTab("signup");
    } catch {
      switchTab("signup");
    }
  }

  signInForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAlert();
    const email = document.getElementById("loginEmail").value;
    const password = document.getElementById("loginPassword").value;
    const emailErr = document.getElementById("loginEmailError");
    const passErr = document.getElementById("loginPasswordError");

    emailErr.classList.toggle("show", !email.trim());
    passErr.classList.toggle("show", !password);
    if (!email.trim() || !password) return;

    const btn = document.getElementById("signInSubmitBtn");
    btn.disabled = true;
    btn.textContent = "Signing in...";
    try {
      await loginStudent({ email, password });
      window.location.href = "index.html";
    } catch (err) {
      showAlert(err.message || "Could not sign in.");
      btn.disabled = false;
      btn.textContent = "Sign In to StudySpace";
    }
  });

  signUpForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAlert();
    const name = document.getElementById("regName").value;
    const email = document.getElementById("regEmail").value;
    const password = document.getElementById("regPassword").value;
    const educationType = eduSelect.value;
    const branch = document.getElementById("regBranch").value;
    const year = document.getElementById("regYear").value;
    const semester = document.getElementById("regSemester").value;
    const useSampleDemo = document.getElementById("regSampleDemo").checked;

    const nameErr = document.getElementById("regNameError");
    const emailErr = document.getElementById("regEmailError");
    const passErr = document.getElementById("regPasswordError");

    nameErr.classList.toggle("show", !name.trim());
    emailErr.classList.toggle("show", !email.includes("@"));
    passErr.classList.toggle("show", password.length < 6);
    if (!name.trim() || !email.includes("@") || password.length < 6) return;

    const btn = document.getElementById("signUpSubmitBtn");
    btn.disabled = true;
    btn.textContent = "Creating account...";
    try {
      await signUpStudent({
        name,
        email,
        password,
        educationType,
        branch,
        year,
        semester,
        useSampleDemo
      });
      window.location.href = "index.html";
    } catch (err) {
      showAlert(err.message || "Could not create account.");
      btn.disabled = false;
      btn.textContent = "Create Student Account";
    }
  });
});

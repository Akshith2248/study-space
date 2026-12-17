/**
 * StudySpace – Minimal Login & Signup Controller (Username, B.Tech Year, Password)
 */

document.addEventListener("DOMContentLoaded", async () => {
  const {
    getActiveUser,
    isFirebaseMode,
    loginStudent,
    signUpStudent
  } = window.StudySpace.Data;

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

  if (!isFirebaseMode()) {
    try {
      const existing = JSON.parse(localStorage.getItem("studyspace_v3_users") || "[]");
      if (!existing.length) switchTab("signup");
    } catch {
      switchTab("signup");
    }
  }

  signInForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAlert();
    const username = document.getElementById("loginUsername").value;
    const password = document.getElementById("loginPassword").value;

    document.getElementById("loginUserError").classList.toggle("show", !username.trim());
    document.getElementById("loginPasswordError").classList.toggle("show", !password);
    if (!username.trim() || !password) return;

    const btn = document.getElementById("signInSubmitBtn");
    btn.disabled = true;
    btn.textContent = "Signing in...";
    try {
      await loginStudent({ username, password });
      window.location.href = "index.html";
    } catch (err) {
      showAlert(err.message || "Could not sign in.");
      btn.disabled = false;
      btn.textContent = "Sign In";
    }
  });

  signUpForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAlert();
    const username = document.getElementById("regUsername").value;
    const year = document.getElementById("regYear").value;
    const password = document.getElementById("regPassword").value;

    document.getElementById("regUserError").classList.toggle("show", !username.trim());
    document.getElementById("regPasswordError").classList.toggle("show", password.length < 4);
    if (!username.trim() || password.length < 4) return;

    const btn = document.getElementById("signUpSubmitBtn");
    btn.disabled = true;
    btn.textContent = "Creating account...";
    try {
      await signUpStudent({ username, year, password });
      window.location.href = "index.html";
    } catch (err) {
      showAlert(err.message || "Could not create account.");
      btn.disabled = false;
      btn.textContent = "Create Account";
    }
  });
});

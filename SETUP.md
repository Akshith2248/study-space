# StudySpace – AI-Powered Academic Planner Setup Guide

StudySpace runs out-of-the-box in **Local Workspace Mode** (using the Python backend server + browser LocalStorage/IndexedDB) and can also be connected to **Firebase** and **Google Gemini / OpenAI** for cloud sync and AI PDF extraction.

## 1. Quick Start (Local Run)

1. Open a terminal in this project folder.
2. Start the backend + static server:
   ```powershell
   python server.py
   ```
3. Open `http://127.0.0.1:8000/login.html` in your browser.

## 2. Optional: Configure AI API (Server-Side Only)

Private API keys are kept strictly on the backend (`server.py`) and are never exposed in frontend code.

1. Copy `.env.example` to `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Add your `GEMINI_API_KEY` (or `OPENAI_API_KEY`) inside `.env`.
3. Restart `python server.py`.
   - When configured, **My Study Materials** uses AI (including multimodal OCR for scanned PDFs) to extract `Subject -> Modules -> Topics -> Subtopics` and Question Bank items.
   - When no API key is configured, StudySpace uses its built-in document parser on the backend so PDF uploads and revision PDF generation still work locally.

## 3. Optional: Configure Firebase (Auth, Firestore & Storage)

1. Create a project in the [Firebase Console](https://console.firebase.google.com/).
2. Enable **Authentication → Email/Password**.
3. Create a **Cloud Firestore** database and deploy `firestore.rules`.
4. Enable **Firebase Storage** and deploy `storage.rules`.
5. Open `js/firebase-config.js` and paste your web app's `firebaseConfig` object (or configure it via **Settings** inside StudySpace).
   - Once configured, signup/login uses Firebase Authentication, structured data saves per `uid` in Firestore, and PDFs upload to `users/{uid}/materials/`.

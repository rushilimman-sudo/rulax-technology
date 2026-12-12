# RULAX AI — Complete Capability & Architecture Guide

> **Technology Beyond Limits.**

Rulax AI is a modular, voice-first personal AI assistant developed for **Rulax Technology**, preserving the white & electric-blue glassmorphic RL rotating-circle interface, four selectable Fish Audio voices, Google Gemini reasoning, and Supabase persistence.

---

## 1. Modular Architecture (10 Engines)

All backend intelligence capabilities are organized into dedicated modules under `backend/src/engines/`:

1. **AI Reasoning Engine** (`backend/src/engines/reasoningEngine.js`) — Domain classification (`coding`, `education`, `business`, `research`, `visual`, `computer`, `conversation`), personalized response style & language adaptation, memory injection, and Rulax AI identity preservation.
2. **Voice Engine** (`backend/src/engines/voiceEngine.js`, `backend/src/services/fishAudioService.js`, `frontend/src/components/ChatScreen/useVoiceAssistant.js`) — Web Speech API recognition, 4 selectable Fish Audio voices (`Dramatic Villain`, `Jordan`, `Female`, `Ethan`), browser `SpeechSynthesis` fallback, automatic voice responses, real microphone-based speech interruption (barge-in), adjustable speech speed (`0.7x`–`1.6x`), and clear microphone permission states.
3. **Memory Engine** (`backend/src/engines/memoryEngine.js`) — Persistent Supabase (`user_preferences`, `user_memories`, `chat_sessions`, `chat_messages`) + local JSON fallback storage, cross-session project/context retrieval, sensitive credential filtering, and full memory/history management & deletion.
4. **Web Research Engine** (`backend/src/engines/webResearchEngine.js`) — Live internet search & URL context via Gemini `googleSearch` grounding, returning verified source links and distinguishing grounded facts from uncertain points.
5. **Computer Interaction Engine** (`backend/src/engines/computerEngine.js`) — Permission-controlled browser app launch and sandboxed file reading/writing strictly limited to explicitly authorized project folders (blocking traversal, system directories, and secret files like `.env`, `.pem`, `.key`).
6. **Vision Engine** (`backend/src/engines/visionEngine.js`) — Multimodal image, screenshot, software error, diagram, UI design, and document (`PNG`, `JPEG`, `WEBP`, `GIF`, `PDF`, `TXT`, `MD`, `CSV`, `JSON`, code) understanding via Gemini `inlineData`.
7. **Coding Assistance Engine** (`backend/src/engines/codingEngine.js`) — Project structure & tech stack inspection plus safe read-only Git status/log inspection inside explicitly authorized project folders.
8. **Task Execution Engine** (`backend/src/engines/taskExecutionEngine.js` & `backend/src/services/actionSystem/`) — Centralized tool routing, schema validation, confirmation receipts, and activity logging. Never claims completion without tool confirmation.
9. **Permission Management Engine** (`backend/src/engines/permissionEngine.js`) — Granular `granted` / `ask` / `denied` tool policies, approved apps, authorized folders, and mandatory approval gates for sensitive/irreversible actions.
10. **Integration Management Engine** (`backend/src/engines/integrationEngine.js`) — Extensible registry reporting true connection status (`connected` vs `not_configured` vs `planned`) without faking unconfigured services.

---

## 2. Capability Status Matrix

### Implemented & Active
- **Real Windows Device Control (`Rulax Device Bridge`)**: Standalone local Windows companion (`device-bridge/`) with one-time pairing, HMAC-SHA256 authenticated loopback communication, auto-reconnect, live UI status pill, and real Windows execution (opening approved apps, opening websites, finding/opening authorized files, system info, battery status, master volume, safe navigation, and approval-gated file modify/delete, settings, and Winget installs).
- **Voice Input & Output**: Microphone capture, 4 Fish Audio voices (plus browser SpeechSynthesis fallback), adjustable speed/language, auto-speak toggle, and real speech interruption (barge-in).
- **Persistent Memory & Preferences**: Supabase tables (`users`, `chat_sessions`, `chat_messages`, `user_preferences`, `user_memories`, `user_integrations`, `workspace_items`, `action_activity_log`) with local JSON fallback when `SUPABASE_SECRET_KEY` is omitted.
- **Internet Search & Grounding**: Live `googleSearch` + `urlContext` grounding with clickable verified source links.
- **Vision & Document Analysis**: Attach images, screenshots, diagrams, PDFs, or text/code files directly in the chat bar.
- **Development & Computer Assistance (Sandboxed)**: Authorize specific project folders in **Control Center → Integrations & Folders** for structure inspection, non-secret file reading, and read-only Git inspection.
- **Education & Business Intelligence**: Domain-adaptive pedagogy (step-by-step guidance) and business/project planning.
- **Permission & Task Execution**: Autonomous low-risk tools + explicit Approve/Deny cards for sensitive actions (`send_message`, `delete_file`, `make_payment`, `share_private_info`, `change_security_settings`, `access_sensitive_account`).

### Requires External API Keys / Configuration
- `GEMINI_API_KEY` — Required for AI reasoning, Vision, and live Google Search grounding.
- `FISH_AUDIO_API_KEY` — Required for live Fish Audio voice synthesis (falls back to browser `SpeechSynthesis` if unset).
- `SUPABASE_URL` & `SUPABASE_SECRET_KEY` — Required for Supabase database persistence (falls back to local JSON store if secret key is unset).
- `GOOGLE_CLIENT_ID` — Optional for verifying live Google OAuth tokens.
- External connectors (`SMTP_HOST`/`SMTP_USER`/`SMTP_PASS`, `GOOGLE_CALENDAR_API_KEY`, `GITHUB_TOKEN`, `CLOUD_STORAGE_BUCKET`, `HOME_ASSISTANT_URL` + `HOME_ASSISTANT_TOKEN`, `RULAX_DESKTOP_BRIDGE_URL`) — Reported honestly as `Not Configured` until credentials are supplied.

### Planned / Future Capabilities
- **Wake-Word Activation (`"Hey Rulax"`)**: Marked as `Planned` — requires dedicated always-on client/native wake-word audio detection when supported by the host platform.
- **Native OS Desktop Control**: Requires an explicit local companion bridge (`RULAX_DESKTOP_BRIDGE_URL`); Rulax AI never pretends to control external OS windows without a connected bridge.

---

## 3. Quick Start & Verification

```bash
# Install all dependencies (root, backend, frontend)
npm run install:all

# Start both backend (port 5000) and frontend (port 3000)
npm run dev

# Start Rulax Device Bridge (local Windows companion on 127.0.0.1:48795)
npm run dev:bridge

# Run backend and device bridge tests
npm run test:backend
npm run test:bridge

# Build frontend production bundle
npm run build
```

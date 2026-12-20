**No, the work is not committed to git.**

Looking at the git status:

```
## feat/google-sso-sync
 M AGENTS.md
 M backend/core/student_portal.py
 M backend/core/student_portal_client.py
 M backend/main.py
 M backend/models/student_portal.py
 M frontend/public/sw.js
 M frontend/src/components/ImportAttendance.tsx
 M frontend/src/components/StudentPortalPromptModal.tsx
 M frontend/src/context/SessionContext.tsx
 M frontend/src/lib/api.ts
?? CHANGE_RECEIPT.md
?? extension/
?? frontend/src/components/PortalGoogleSync.tsx
?? frontend/src/lib/portalBridge.ts
```

All 14 modified files + 3 new files are in the **working tree** (modified or untracked), but **none are staged or committed**. The changes exist on disk within the `feat/google-sso-sync` branch, but they haven't been `git add`+`git commit`ted.

If you want them committed, I can stage and commit them with appropriate conventional commit messages.
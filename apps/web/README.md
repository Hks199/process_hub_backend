# Process Hub web app

This is the React, TypeScript and Vite frontend for the Process Hub backend. The application screens are implemented in `src/main.tsx` and styled in `src/style.css`.

## Start locally

Start the backend first in a terminal:

```powershell
cd D:\sunvika\process_hub\process_hub_backend
npm start
```

In another terminal:

```powershell
cd D:\sunvika\process_hub\process_hub_webApp
npm run dev
```

Open the Local URL printed by Vite, normally http://localhost:5173. The login screen appears first. The Process Hub MD credentials are in the backend's ignored `.env` file under `BOOTSTRAP_MD_EMAIL` and `BOOTSTRAP_MD_PASSWORD`; they are separate from the management app account. Change the initial password after signing in.

The API URL is configured by `VITE_API_URL` in `.env`. Use Load more cases to fetch additional pages. Search and summary counts cover loaded cases. Customer searches return up to 50 matches. Team access and dynamic values are available to MD; other views and actions depend on the current role and assignment.

To see all three projects in VS Code, open `D:\sunvika\process_hub\process_hub_backend\process_hub.code-workspace`.

# Process Hub mobile app

This is the React Native and Expo client for the Process Hub backend. The application screens are implemented in `App.tsx`.

Start the backend, then run the mobile client:

```powershell
cd D:\sunvika\process_hub\process_hub_mobileApp
npm start
```

Open the app in a compatible Expo client or an Android/iOS emulator. The API address is set by `EXPO_PUBLIC_API_URL` in `.env`. For a physical phone, use the computer's current Wi-Fi address and ensure the phone can reach port 5001; `localhost` refers to the phone itself. Update the address whenever the computer's network address changes. Use HTTPS outside local development.

Sign in with a separate Process Hub account. The first MD credentials are in the backend's ignored `.env` under `BOOTSTRAP_MD_EMAIL` and `BOOTSTRAP_MD_PASSWORD`; change the initial password after signing in. Use Load more cases to fetch additional pages. Search and summary counts cover loaded cases. Customer searches return up to 50 matches.

To see all three projects in VS Code, open `D:\sunvika\process_hub\process_hub_backend\process_hub.code-workspace`.

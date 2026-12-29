# SOB Personnel Management System

Frontend foundation for the Republic Command portal, built with plain HTML, CSS and JavaScript for GitHub Pages. No React, Node packages, build process, or external CDN dependencies.

## Deploy
1. Extract the archive. Copy the **contents** of this folder into the root of your `sob-personnel` repository (not an extra nested folder).
2. Commit via a feature branch and pull request if you protected main.
3. In GitHub: Settings → Pages → Build and deployment → Deploy from a branch → main → / (root) → Save. If Pages is unavailable for a private organization repo, check your organization's plan.
4. Open the Pages URL shown in Settings. Relative asset paths and hash routing support project-site subpaths without custom redirects.

## Preview locally
Open index.html directly in your browser, or run `python -m http.server 8000` from this folder and visit http://localhost:8000.

## What's included
- Member home, personnel directory, dossier, ORBAT, billeting, attendance, training, examinations, awards, leaderboard, S-Shops, and staff dashboard/administration.
- Search and unit filters, dossier tabs, operation filters, individual and unit standings, role previews and editable demo records.
- Preview roles: Member (read only), Staff (edit demo records), Administrator (staff access plus reset). Demo changes persist in localStorage on the current browser only.
- Leaderboard uses provisional scoring: eliminations × 1, vehicle kills × 5, medical revives × 8. Unit ranking uses average score per scored member-operation.
- Fictional data and the previously approved portal imagery.

## Security and next steps
This is a static **prototype**, not a secured personnel system. All demo data is intentionally public and inspectable in source. The role selector is not authentication and cannot enforce real access. Do not put genuine member information, Discord tokens, OAuth client secrets, service-role keys or private API keys into this repository.

Next: create Supabase schema, configure Discord OAuth, implement server-enforced membership and row-level security, replace the demo data adapter, connect Raid-Helper and the Arma 3 statistics integration. Before using real data, remove the demo role selector and test all access policies with unauthorized and authorized accounts. Keep integration secrets only in trusted server environments.

## Files
- index.html — shared page shell
- assets/css/style.css — Republic Command theme and mobile layout
- assets/js/data.js — fictional demo fixture
- assets/js/app.js — navigation, screens, filters, role previews and local demo edits
- assets/images/command-art.png — original portal artwork
- .nojekyll — serve the static files without Jekyll processing

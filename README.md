# Mindboard

Mindboard is a browser-based project canvas. Add groups and tasks, check off work to update group and project progress, and drag group headers to move cards. Drag the background to pan, scroll or use the zoom buttons to zoom, and click **Fit board** to see the full canvas. Use **Export** to save a JSON backup and **Import** to restore it.

Use **Celebrations** to choose **Full**, **Subtle**, or **Off**. The choice is saved in this browser. Reduced-motion mode shows static decorations, and reopening an already completed board shows its decorations without replaying the animation.

## Develop locally

Serve the static files with Python 3 and open [http://localhost:8000](http://localhost:8000).

```sh
python3 -m http.server 8000 --directory public
```

You can also open `public/index.html` directly for a quick preview. Use a consistent HTTP address for reliable local storage. Local boards use the current browser's storage and work with the default empty cloud configuration.

Run the tests with Node.js 20 or later. The app and tests have no package dependencies.

```sh
node tests/mindboard.test.js
```

## Deploy to GitHub Pages

1. Push the `main` branch to your `mindboard` repository. A public repository supports [GitHub Pages on GitHub Free](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).
2. In the repository's **Settings → Pages**, set **Source** to **GitHub Actions**. In **Actions**, run **Deploy Mindboard to GitHub Pages** manually for the first deployment. Later pushes to `main` run it automatically.
3. Open the URL reported by the workflow. The site publishes only `public/` and works in local mode until you configure Supabase.

## Enable shared boards with Supabase

1. Create or select a dedicated Supabase **Free** project with the [Data API](https://supabase.com/docs/guides/api) enabled. If you already used the archive's SQL, use the same project to keep its boards.
2. Open the project's **SQL Editor**, paste [supabase/schema.sql](supabase/schema.sql), and run it. The script can be rerun and preserves existing rows.
3. In your GitHub repository's **Settings → Secrets and variables → Actions → Variables**, set `SUPABASE_URL` to the project URL and `SUPABASE_PUBLISHABLE_KEY` to the project's `sb_publishable_…` key. Run the Pages workflow again. For local development you can set the same public values in `public/config.js` and serve the directory over HTTP. Use the project's publishable key and keep database passwords, secret keys, and service-role keys outside the site and repository. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)
4. At the deployed URL, click **Share board** to create a shared copy of the local board. Open the link in two browsers or browser profiles and verify that task edits, completion, and card movement appear in both. Edit the same task text in both browsers before either refreshes to check the conflict prompt. Refresh both browsers to verify persistence.
5. Open the site URL without the `#board=…` fragment to return to your local board. Edit it or import another board, then click **Share board** to create a separate shared board.

### My Boards

Open **My Boards** to find the shared boards you opened or created in the current browser profile. Use **New board** for a blank shared board, **Open local board** to return to your device-only board, or **Share board** to copy the current board's edit link.

The browser that creates a shared board also saves its owner credential. **Delete** removes the board contents from Supabase and retires its link for everyone. Collaborators may still have local copies. Board lists and owner credentials are browser-specific. Clearing site data removes them. Boards created before this feature still open with their existing links and have no owner credential.

For an existing deployment, rerun [supabase/schema.sql](supabase/schema.sql) in the SQL Editor **before** deploying the new frontend. The updated schema keeps existing boards and supports the previous frontend during rollout.

Treat each shared URL as a private edit credential. Anyone with the full link can read and edit that board. Share links with your team directly. Mindboard records remembered links in the current browser. The database provides access to individual boards through their exact keys.

## How it works

- `public/index.html` and `public/styles.css` define the canvas. `public/app.js` handles interactions and browser storage. `public/board.js` normalizes board data and applies edits.
- `public/cloud.js` polls while the tab is visible, at most once every 2.5 seconds when idle. Unchanged revisions return just the revision number. Each pending edit records the value the editor saw. Independent changes merge. If both clients change the same value, or a deletion or import would discard a newer edit, the editor chooses which change to keep. Writes use compare-and-swap on the database revision. `public/boards.js` builds the browser's overview from saved board links and snapshots.
- Browser storage keeps a local copy of the shared board and queues edits through disconnects and reloads when storage is available. Reconnect to sync pending changes. Export backups for portability.
- `supabase/schema.sql` keeps board rows in a private schema with row-level security enabled and direct guest access revoked. The read and write functions require a random 256-bit board key. The key lives in the URL fragment and is sent in the request body to Supabase. Deleting a board also requires a separate random 256-bit owner credential whose digest is stored in Supabase. The owner credential stays out of links and exports.
- Boards support 150 groups, 300 tasks per group, and 1 MB of board data. The [Supabase Free plan](https://supabase.com/pricing) is suitable for small teams within its storage, egress, and activity limits. Free projects may pause after inactivity.

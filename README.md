# GroupShare Pro (CiriaQ Technologies)

Chrome extension (Manifest V3, vanilla JS, no build step) that organizes sharing one Facebook post to many groups: your own, a Page's, or another person's, as long as Facebook shows a Share button on it.

## Install (developer mode)
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this folder.
3. Pin GroupShare Pro, click it, then click **Open workspace**.

## Multi-Share on Facebook
- **One group list per profile or Page:** GroupShare reads which profile or Page you are using from Facebook's left menu on the home page. Each one sees only its own groups; switch to another Page and its groups sync on the next Multi-Share. Groups of other accounts are kept (with their tags, notes and history) but hidden.
- **Your groups load by themselves:** the first time you open the picker (and when the list is over a day old) a small Facebook window opens "Your groups", scrolls it, saves the groups and closes itself. They appear in the picker as they load. **↻ Sync** reloads them any time. You can also do it by hand on https://www.facebook.com/groups/joins/ with **Load all & import**.
- **Share a post:** every post gets a blue **Multi-Share** button next to Share (detected by Facebook's share-button marker or its English/Filipino label).
  1. *Select Groups To Share With*: search, **+ Add** per group, Select all, Reset, a **Your list** of chips, **Presets** menu and **Save as Preset**.
  2. *Share to Multiple Groups*: post link, optional **post text** and optional **first comment**.
  3. The groups go to the GroupShare queue; **Open GroupShare panel** walks through them. The panel copies the first comment for you after each share.
- **Posting in each group:** the panel opens the group's own page and copies your text plus the post link. Click **Write something…**, paste, wait for Facebook's preview of the post, and press **Post**. Because you post from inside the group, it lands in that group (Facebook's share window would start on your own Feed instead).
- **Message templates:** save a message as a template (Share screen → *Save as template*) and pick it in the panel or the Multi-Share picker. `{group}` becomes each group's name, e.g. "Hi mga ka-{group}!". Manage them under Presets.
- **Group tags and rules:** in Groups, press *Edit* on a group to give it tags (e.g. *Putatan, Buy & Sell*) and rules notes (e.g. *weekends only*). Add whole tags at once when choosing groups; the rules show in the panel before you open that group.
- **Group performance:** each group shows posted / pending / failed counts, its accepted rate and last share. Sort by *Best accepted first* to find the groups worth keeping.
- **Safe pacing and daily limit** (Settings): after each share the next group waits (default 3 minutes, with a countdown) and opens by itself if auto-next is on. Past the daily limit (default 20) GroupShare warns you and stops opening groups by itself.
- **Groups that stopped working:** when a group's last 3 shares failed or were skipped, the Groups tab suggests marking it *Unavailable* and taking it out of presets (or *Keep them*).
- **Keyboard shortcuts:** after posting in the group you opened, press **Alt+Shift+P** (submitted) or **Alt+Shift+A** (needs admin approval). Change them at `chrome://extensions/shortcuts`.
- **Reminders:** with notifications on, Chrome reminds you when the pacing wait is over and the next group is ready, and at 8 AM the next day when the daily limit stopped a session. Click the reminder to open the panel.
- **Backup and restore** (Settings): *Download backup* saves everything to a JSON file; *Restore backup* checks the file and replaces this browser's data with it.
- Not seeing the button? Reload the extension in `chrome://extensions`, refresh Facebook, and check the page console (F12) for `[GroupShare Pro]` lines.
- If the post's link can't be read (Facebook often hides it until you hover the time), paste it from the post's ··· menu → Copy link.

## How sharing works
Facebook has no official API for posting into arbitrary groups, and scripted clicking in its UI risks the account. So every share is **user-assisted**:

1. The extension opens the group's page and copies your text plus the post link.
2. In the group you click **Write something…**, paste, and post. Facebook shows the original post as a preview.
3. You record the result: *Submitted*, *Needs admin approval*, *Failed* or *Skip*.

The extension never clicks, types or posts on Facebook, and it never reads cookies, tokens or passwords. If a Facebook tab hits a checkpoint/CAPTCHA page, all running sessions pause automatically (the service worker watches tab URLs).

## Layout
| Path | What |
|---|---|
| `manifest.json` | Permissions: storage, sidePanel, scripting, notifications, alarms; keyboard commands; host access to facebook.com only |
| `background/service-worker.js` | Toolbar badge, checkpoint auto-pause, reminders, keyboard shortcuts, history pruning, and the validated message API used by Multi-Share. Stateless (MV3 workers get suspended) |
| `content/multishare.js` | On facebook.com: Multi-Share button + group picker, and the group import bar on /groups/joins/ |
| `lib/store.js` | Data model + queue/duplicate/history logic (pure, tested) |
| `lib/facebook.js` | Post/group URL validation, share-dialog URL, page reader |
| `sidepanel/` | Main workspace: Home, Share (Post → Groups → Review → Progress), Groups, Presets, History, Settings |
| `popup/` | Quick status + open workspace |
| `ui/base.css` | Design tokens and components: see `DESIGN.md` |
| `scripts/make-icons.mjs` | Regenerates `assets/icons/*.png` |
| `docs/PRIVACY.md`, `docs/STORE_LISTING.md` | Privacy policy and the Chrome Web Store submission kit |

## Test
```
node --test test/
```
Covers URL parsing, duplicate protection, backup checks, dead-group detection, reminders, task/session transitions, pause/cancel, history pruning and CSV export.

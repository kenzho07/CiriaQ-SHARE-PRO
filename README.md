# GroupShare Pro (CiriaQ Technologies)

Chrome extension (Manifest V3, vanilla JS, no build step) that organizes sharing one Facebook post to many groups: your own, a Page's, or another person's, as long as Facebook shows a Share button on it.

## Install (developer mode)
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this folder.
3. Pin GroupShare Pro, click it, then click **Open workspace**.

## Multi-Share on Facebook
- **Your groups load by themselves:** the first time you open the picker (and when the list is over a day old) a small Facebook window opens "Your groups", scrolls it, saves the groups and closes itself. They appear in the picker as they load. **↻ Sync** reloads them any time. You can also do it by hand on https://www.facebook.com/groups/joins/ with **Load all & import**.
- **Share a post:** every post gets a blue **Multi-Share** button next to Share (detected by Facebook's share-button marker or its English/Filipino label).
  1. *Select Groups To Share With*: search, **+ Add** per group, Select all, Reset, a **Your list** of chips, **Presets** menu and **Save as Preset**.
  2. *Share to Multiple Groups*: post link, optional **post text** and optional **first comment**.
  3. The groups go to the GroupShare queue; **Open GroupShare panel** walks through them. The panel copies the first comment for you after each share.
- **Helper on the share dialog:** each Facebook share dialog opened by GroupShare shows a card (top-right) with "GroupShare · 2 of 60", the group to pick, **Copy group name / message / first comment**, and the result buttons (**✓ Posted, Needs approval, It failed, Skip group**). Tapping a result opens the next group's dialog in the same tab. "Facebook showed a warning" pauses the session. The card shows on the share tab even when Facebook redirects sharer.php to the feed's "Create post". You still pick the group (under your name: **Feed → Group**) and press Post on Facebook.
- Not seeing the button? Reload the extension in `chrome://extensions`, refresh Facebook, and check the page console (F12) for `[GroupShare Pro]` lines.
- If the post's link can't be read (Facebook often hides it until you hover the time), paste it from the post's ··· menu → Copy link.

## How sharing works
Facebook has no official API for posting into arbitrary groups, and scripted clicking in its UI risks the account. So every share is **user-assisted**:

1. The extension opens Facebook's official share dialog (`sharer.php`) and copies your message.
2. You pick the group as the destination (**Group**, or **Share to groups** in Post settings), paste, and post. With no group selected, Facebook posts on your own profile or Page.
3. You record the result: *Submitted*, *Needs admin approval*, *Failed* or *Skip*.

The extension never clicks, types or posts on Facebook, and it never reads cookies, tokens or passwords. If a Facebook tab hits a checkpoint/CAPTCHA page, all running sessions pause automatically (the service worker watches tab URLs).

## Layout
| Path | What |
|---|---|
| `manifest.json` | Permissions: storage, sidePanel, scripting, notifications; host access to facebook.com only |
| `background/service-worker.js` | Toolbar badge, checkpoint auto-pause, history pruning, and the validated message API used by Multi-Share. Stateless (MV3 workers get suspended) |
| `content/multishare.js` | On facebook.com: Multi-Share button + group picker, and the group import bar on /groups/joins/ |
| `lib/store.js` | Data model + queue/duplicate/history logic (pure, tested) |
| `lib/facebook.js` | Post/group URL validation, share-dialog URL, page reader |
| `sidepanel/` | Main workspace: Home, Share (Post → Groups → Review → Progress), Groups, Presets, History, Settings |
| `popup/` | Quick status + open workspace |
| `ui/base.css` | Design tokens and components: see `DESIGN.md` |
| `scripts/make-icons.mjs` | Regenerates `assets/icons/*.png` |

## Test
```
node --test test/
```
Covers URL parsing, duplicate protection, task/session transitions, pause/cancel, history pruning and CSV export.

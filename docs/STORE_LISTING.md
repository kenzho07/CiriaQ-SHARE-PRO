# Chrome Web Store submission kit

Everything to paste into the Chrome Web Store Developer Dashboard. Nothing here is submitted automatically.

## Before you submit

1. Create a developer account at https://chrome.google.com/webstore/devconsole (one-time US$5 fee) and verify your email.
2. Build the upload ZIP (extension files only, no tests, docs or scripts) from the project folder:
   ```powershell
   python scripts/pack.py
   ```
   It writes `dist/groupshare-pro-<version>.zip`. Raise `version` in `manifest.json` before every new upload.
3. Take at least one screenshot, **1280×800** or **640×400** (PNG or JPEG): the side panel during a session, the Multi-Share picker on Facebook, and the Groups tab work well. Blur any private names.
4. Optional: a small promo tile, **440×280**.
5. Privacy policy URL — it must be a public web page that anyone can open. Paste the text of `docs/PRIVACY.md` into a
   public page you control (for example a Google Sites page or a public GitHub Gist) and use that link. Don't link the
   code repository: if it is private, reviewers can't open the policy and the item is rejected.

## Store listing

**Name:** GroupShare Pro

**Summary (max 132 characters):**
Share any Facebook post to the groups you choose, one by one, with templates, safe pacing and a history of every share.

**Category:** Social & Communication (or Productivity)

**Language:** English

**Description:**

GroupShare Pro helps you share a Facebook post — yours, a Page's or another person's — to many Facebook groups, without losing track.

You stay in control: GroupShare opens each group and copies your text and the post link. You paste and press Post yourself, then record what happened. It never clicks, types or posts for you.

Features
• Multi-Share button on Facebook posts: pick groups, write your text, start.
• Import the groups you belong to from your own "Your groups" page, or add them by link.
• A separate group list for each profile or Page you use.
• Presets, tags and per-group rules or notes.
• Message templates with {group} to put each group's name in your text.
• Safe pacing between groups and a daily limit to protect your account.
• Duplicate protection: it warns before sharing the same post to the same group again.
• Reminders when the next group is ready.
• Keyboard shortcuts: Alt+Shift+P (submitted), Alt+Shift+A (needs approval).
• Group performance: accepted rate per group, and a hint when a group keeps failing.
• History with CSV/JSON export, backup and restore.

Privacy
All data stays in your browser. No account, no server, no tracking. GroupShare Pro never asks for your Facebook password and never reads cookies or tokens.

By CiriaQ Technologies.

## Privacy practices tab

**Single purpose:**
Help the user share an existing Facebook post to Facebook groups they choose, one group at a time, with the user posting each share themselves.

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| storage | Saves the user's group list, presets, templates, share history and settings locally in the browser. |
| sidePanel | The main workspace where the user chooses groups and follows each share. |
| scripting | Reads the post or group link from the Facebook tab the user is viewing when they press "Use current tab" or "Add the group open in this tab". |
| notifications | Tells the user when the next group is ready after the pacing wait, and when a Facebook security check paused a session. |
| alarms | Schedules those reminders (MV3 service workers cannot keep timers). |
| Host permission facebook.com | Adds the Multi-Share button next to Facebook's Share button and reads the user's own "Your groups" list when they import groups. |

**Remote code:** No, I am not using remote code. (All scripts are in the package; no eval.)

**Data usage — check these boxes:**
- Personally identifiable information: **Yes** (the name of the Facebook profile/Page in use, kept locally).
- Website content: **Yes** (group names and post links the user chooses, kept locally).
- Everything else (health, financial, authentication, personal communications, location, web history, user activity): **No**.

**Certify:**
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

## Permission review (done for 1.1.0)

| Permission | Kept? | Note |
| --- | --- | --- |
| storage, sidePanel, scripting, notifications, alarms | Yes | Each is used as described above. |
| `https://www.facebook.com/*`, `https://web.facebook.com/*` | Yes | Content script and page reads. |
| `https://m.facebook.com/*` | Yes | Only so "Use current tab" works when the user has the mobile site open. |
| tabs, cookies, webRequest, `<all_urls>` | Not requested | Not needed. |

## Review risks to expect

- Reviewers look closely at extensions that post to social networks. The description and the in-app flow make clear the user posts every share manually; keep it that way.
- Mention in the "Notes for reviewer" field: "The extension never posts automatically. Test by opening any public Facebook post, pressing Multi-Share, choosing a group, and following the side panel."

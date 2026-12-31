# VoidLink for friends

These steps take you from nothing to a working VoidLink account on your phone.
You need a phone, an internet connection and the links I send you. Plan about
10 minutes.

## 1. Install Tailscale and make your own free account

1. Open the app store on your phone (Google Play on Android, App Store on
   iPhone). Search for **Tailscale** and install it.
2. Open Tailscale and tap **Sign up** (or **Get started**). Make your own free
   account with your email address. Use the same account for every step below.
3. On iPhone, allow the VPN option when the phone asks.

## 2. Accept the shared computer

I share my laptop with your Tailscale account. You get a share link from me.

1. Tap the share link on your phone. It opens Tailscale.
2. Sign in with the same account as in step 1.
3. Tap **Accept**. My laptop now appears in Tailscale under **Machines**.
4. Open Tailscale and make sure the switch is **on**. On iPhone a small **VPN**
   sign at the top of the screen shows that it is on. If the switch is off, the
   VoidLink link will not open.

## 3. Open VoidLink and create your account

1. Open the app link I send you (it starts with `https://` and ends with
   `?invite=...`) in your phone browser: Chrome on Android, Safari on iPhone.
2. The **Create your account** form opens with your invite code already filled
   in. If you do not have an invite link, tap **Create account** and type the
   code I sent you.
3. Type a username, your display name, an email address and a password. Tap
   **Create account**. If the code is missing or expired, ask me for a new
   invite link.
4. **Save your recovery code.** The app shows it one time. Write it down or
   copy it to a safe place. It is the only way to reset your password without me.
5. Finish the welcome steps: find people, open a chat and send a message.

## 4. Put VoidLink on your home screen

**Android (Chrome):**

1. Open the app link in Chrome.
2. Tap the three dots (⋮) at the top right.
3. Tap **Add to Home screen** (or **Install app**), then **Install** / **Add**.
4. Open VoidLink from the new icon.

**iPhone (Safari):**

1. Open the app link in Safari (not inside another app).
2. Tap the **Share** button (a square with an arrow).
3. Scroll down, tap **Add to Home Screen**, then **Add**.
4. Open VoidLink from the new icon. On iPhone, notifications work only from
   this icon.

## 5. Allow microphone, camera and notifications

The first time the app needs them, the phone asks you. Tap **Allow**.

- **Microphone and camera:** asked when you join a call or record a voice note.
  Tap **Allow**, then wait for the preview.
- **Notifications:** in VoidLink open **More** → **Settings**, find
  **Notifications**, tap **Turn on push**, then **Allow** when asked.

If you tapped **Block** or **Don't allow** by mistake:

- **Android Chrome:** tap the lock or tune icon left of the address, tap
  **Permissions**, set Microphone, Camera and Notifications to **Allow**, then
  reload the page.
- **iPhone camera and microphone:** open the phone **Settings** app, find
  **Safari** (or **Chrome**) and turn Microphone and Camera on.
- **iPhone notifications:** open phone **Settings** → **Notifications** →
  **VoidLink** → **Allow Notifications**. Do this only if VoidLink is on your
  home screen.
- Then open VoidLink again from its home screen icon. In Settings →
  Notifications, tap **Send test**.

## 6. If something does not work

| What you see | What is probably wrong | What to do |
| --- | --- | --- |
| The app link does not open ("This site can't be reached" or a blank page) | Tailscale is off, the share was not accepted, or my laptop is off or asleep | Open Tailscale; check the switch is on and my laptop is under Machines; tap the share link again and accept it; tell me if it still fails |
| Camera or microphone does not work, no question appears | Permission was blocked earlier, or the link opened in another browser | Allow microphone and camera again (step 5); close the app and open it from the home screen icon; try again |
| A call connects but there is no sound | Volume is low, or the microphone is muted | Turn the volume up; tap the microphone button if it shows muted; ask the other person to do the same |
| A call drops or is hard to hear | Weak Wi-Fi or mobile signal, battery saver, or my laptop went to sleep | Move closer to the Wi-Fi, turn battery saver off, keep VoidLink open; ask me to check that my laptop is awake |
| Notifications do not arrive | Notifications not allowed, Do Not Disturb / Focus is on, battery saver is on, or on iPhone the app was not opened from the home screen | Allow notifications (step 5); turn off Do Not Disturb / Focus and battery saver; on iPhone open the app from its icon; in Settings → Notifications tap **Send test** |
| "Group calls are not available right now." | Group calls are not working on the server now | Use a 1-to-1 call; tell me what you saw |
| I forgot my password | You need your recovery code | On the sign-in screen tap **Forgot password?**, enter your username and recovery code, set a new password. If you lost the code, ask me |

If you still have a problem, tell me your phone model, which browser you use,
and what you see on the screen. A photo of the screen helps.

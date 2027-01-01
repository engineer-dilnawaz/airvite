/** One thing a release added, with a way to try it. */
export interface Feature {
  title: string;
  description: string;
  /** What to do to see it working. */
  tryIt: string;
  /** Shown only in that app's notes; without it, in both. */
  on?: "android" | "laptop";
}

/** What each release added, newest first. Add an entry here when a release ships something people will notice. */
/**
 * `required`: a hard update. The Android app on an older version asks for it and can't be used until it's installed;
 * any other update it offers softly, with Later. Set it only for a release older apps can't work with.
 */
export const RELEASES: { version: string; required?: boolean; features: Feature[] }[] = [
  {
    version: "0.2.44",
    features: [
      {
        title: "The Wi-Fi Lounge is off",
        description:
          "The Wi-Fi Lounge, a chat anyone on the Wi-Fi could read, is now off unless you turn it on, and what it kept before is removed once. For chatting with several people, make a group: only those you add see it.",
        tryIt: "Settings → Chats → Wi-Fi Lounge, if you want it back.",
      },
      {
        title: "New chat wallpapers",
        description: "Chat backgrounds are now full of small line drawings, in light and dark: Doodles, Tech, Nature, Food and Travel, or Plain.",
        tryIt: "Settings → Chats → Chat wallpaper.",
      },
      {
        title: "My Notes",
        description: "Your chat with yourself is now called My Notes.",
        tryIt: "Open the chat list.",
      },
      {
        title: "Downloads named AirVite",
        description: "The app and its installers now download as AirVite, from the website, a laptop's Get AirVite page and updates.",
        tryIt: "Nothing to do.",
      },
      {
        title: "Storage opens at once",
        description: "Settings → Storage shows its numbers straight away and checks them again quietly, instead of Measuring… every time you open it.",
        tryIt: "Settings → Storage, then leave and open it again.",
      },
      {
        title: "Share links picture in dark",
        description: "The picture on an empty Share links page shows its lines of writing in the dark theme too, instead of two blank cards.",
        tryIt: "Open Share links with none made yet, in the dark theme.",
      },
    ],
  },
  {
    version: "0.2.43",
    features: [
      {
        title: "Safe when storage runs out",
        description:
          "AirVite keeps 200 MB free so your chats can always save. A file that would eat into it waits, a pill at the top says storage is full, and once there's room again the pill goes and the file comes by itself. Nothing saved before is ever lost.",
        tryIt: "Nothing to do. If storage fills up, tap the pill to see what to do.",
      },
      {
        title: "Problems told inside AirVite",
        description: "When something goes wrong on the laptop, such as its disk filling up, AirVite says so in its own window, with Report this problem, instead of a system popup.",
        tryIt: "Nothing to do.",
        on: "laptop",
      },
      {
        title: "A clear screen instead of a crash",
        description: "If AirVite can't open your chats when it starts, for example because storage is full, it says why and what to do, with Try again, instead of closing each time you open it. Nothing is deleted.",
        tryIt: "Nothing to do.",
      },
      {
        title: "Clipboard pictures after a restart",
        description: "A picture shared through the clipboard from a laptop that had just restarted now arrives, instead of sometimes waiting until it was shared again.",
        tryIt: "Share a picture from one laptop's clipboard right after restarting it.",
        on: "laptop",
      },
    ],
  },
  {
    version: "0.2.42",
    features: [
      {
        title: "Clipboard grid like the phone's",
        description: "The clipboard's grid shows square cards, two side by side even in a narrow window: when and who at the top, the words or picture in the middle, the buttons at the foot.",
        tryIt: "Clipboard → grid view, then make the window narrow.",
        on: "laptop",
      },
      {
        title: "Keeping a guest chat on an iPhone",
        description: "A guest chat added to an iPhone's Home Screen from the chat page now shows AirVite's icon, and says to add airvite.vercel.app instead, which keeps every chat, rather than an error about a missing invite.",
        tryIt: "Join as a guest on an iPhone and add the page to the Home Screen.",
      },
      {
        title: "AirVite's icon when installing",
        description: "Android's install check shows AirVite's icon instead of a plain robot.",
        tryIt: "Update from Settings → About.",
        on: "android",
      },
      {
        title: "Steadier when the history can't be saved",
        description: "A moment when the laptop can't open its history file no longer counts as a crash: it keeps going, and saves again on the next change.",
        tryIt: "Nothing to do.",
        on: "laptop",
      },
    ],
  },
  {
    version: "0.2.41",
    features: [
      {
        title: "Sharing in opens the chat again",
        description: "Sharing from the gallery or a file manager opens the chat you pick with the files in its composer. In 0.2.40 picking the chat did nothing.",
        tryIt: "Select a photo in the gallery, tap Share, pick AirVite and a chat.",
        on: "android",
      },
      {
        title: "Issues go up from busy phones",
        description: "An issue logged in Developer mode is sent even when the phone's log is long: only its newest part goes, so the website no longer refuses it as not looking right on every try.",
        tryIt: "Settings → Developer mode → Log an issue, then Try again on any that wouldn't go.",
        on: "android",
      },
    ],
  },
  {
    version: "0.2.40",
    features: [
      {
        title: "Shared in, ready to send",
        description: "Files shared to AirVite from the gallery or a file manager open in the chat you pick, in its composer: choose Copy or Stream, add a message or more files, then Send.",
        tryIt: "Select photos in the gallery, tap Share, pick AirVite and a chat.",
        on: "android",
      },
      {
        title: "Everyone on the Wi-Fi, even without Bonjour",
        description: "Devices shows every AirVite on the Wi-Fi even where Bonjour can't be heard, as on some Huawei phones: they're found by asking the Wi-Fi who's there.",
        tryIt: "Pull down on Devices.",
      },
      {
        title: "Haptics on more phones",
        description: "Tabs, buttons and switches give a light tap on phones that ignored them before, some Huawei phones among them.",
        tryIt: "Switch tabs with vibrate on touch turned on in the phone's settings.",
        on: "android",
      },
    ],
  },
  {
    version: "0.2.39",
    features: [
      {
        title: "Notifications on older phones",
        description: "On Android 12 or older, messages, calls and file transfers now show their notifications. Until now none showed there at all.",
        tryIt: "On an Android 12 phone, leave the app and have someone send you a message.",
        on: "android",
      },
      {
        title: "Previews on older phones",
        description: "Text, code and table files open in the preview on Android 12 or older, inside zips too, instead of saying Couldn't open. Share links no longer close the app on Android 13 or older.",
        tryIt: "Open a .js or .txt file from a chat or a zip on an Android 12 phone.",
        on: "android",
      },
      {
        title: "Their photo straight away",
        description: "A device your phone reaches without finding it nearby first shows its photo from the start, not its default face for a while.",
        tryIt: "Message your phone from the laptop and look at the laptop's picture in the chat list.",
        on: "android",
      },
      {
        title: "Long lines wrap in a narrow window",
        description: "With Wrap on, a long line with no spaces, like a link or a cURL command, wraps inside the window instead of running off its edge.",
        tryIt: "Open a cURL command in a narrow window and turn on Wrap.",
        on: "laptop",
      },
    ],
  },
  {
    version: "0.2.38",
    features: [
      {
        title: "Know when they're away",
        description: "Calling a phone that has left the Wi-Fi, or that drops off while it rings, no longer rings into nothing: within about 10 seconds the call screen says Offline, closes, and a sheet tells you they're away, or that your own phone is offline, with Call again.",
        tryIt: "Call a paired phone and turn its Wi-Fi off while it rings (both phones on this version).",
        on: "android",
      },
      {
        title: "Call rows like WhatsApp",
        description: "A call in the chat shows as a proper call card: the phone in a round badge, red when missed, Voice call or Missed voice call, how long you talked or what came of it, and the time. Tap it to call back.",
        tryIt: "Open a chat you've called in and tap a call row.",
        on: "android",
      },
      {
        title: "Recording audio…",
        description: "While someone records a voice note for you, their chat says recording audio…, the way it says typing… while they type.",
        tryIt: "Hold the mic in a chat and watch the other device's chat header.",
      },
      {
        title: "One update download at a time",
        description: "Once an update starts downloading, Update can't start it again. From 100% it says Installing… until Android's installer shows, and if you back out of the installer, Update opens it again without downloading it all over.",
        tryIt: "Settings → About → Update when one is offered.",
        on: "android",
      },
      {
        title: "Notes in share links",
        description: "A new link can carry notes as files: tap Notes, paste or type, and add as many as you like. JSON becomes a .json file, Markdown a .md, code a .md with a code block, anything else a .txt, named as you type or after your device.",
        tryIt: "Share link → New link → Notes.",
      },
      {
        title: "Guests keep their chats",
        description: "A guest who joins from your QR code finds the chat again on airvite.vercel.app, with nothing to save: it lists their chats and one tap takes them back in, for up to 30 days. New people still need a fresh QR code. On an iPhone, adding the site to the Home Screen keeps the chats for good.",
        tryIt: "Join as a guest from a QR code, close the tab, then open airvite.vercel.app/g.",
      },
      {
        title: "Stream colours",
        description: "The stream icon on a streamed photo, video or album shows its state: green while it streams, grey while the sender is offline, red once they've stopped it.",
        tryIt: "Look at a streamed album, then stop sharing it.",
      },
      {
        title: "Guests can stop sharing",
        description: "A guest in a browser now gets Stop sharing on the files they streamed, as in the apps. Stopped files stay stopped after a reload until they tap Share again.",
        tryIt: "As a guest, share a photo, then tap Stop sharing on its strip.",
      },
      {
        title: "Guest videos and streamed pictures",
        description: "Videos shared from an iPhone guest get their preview picture, and paging through streamed pictures no longer piles up stream markers in the viewer's header.",
        tryIt: "Have an iPhone guest share a few videos, then open them and page with Next.",
      },
    ],
  },
  {
    version: "0.2.37",
    features: [
      {
        title: "No more \"not on AirVite\" tag",
        description: "A device on your Wi-Fi that you haven't connected with yet no longer carries a \"not on AirVite\" tag, which read as if AirVite wasn't installed on it. It shows as Available with Connect beside it.",
        tryIt: "Open Devices: devices you haven't connected with show Available and Connect.",
      },
      {
        title: "Calls ring over the lock screen",
        description: "A voice call coming in with the phone locked opens the call screen over the lock screen and wakes it, like a phone call. While you're using the phone, a call banner shows with Answer and Decline.",
        tryIt: "Lock one phone and call it from the other (Voice calls (test) on in Settings → Chats on both).",
        on: "android",
      },
      {
        title: "Reconnecting, not cut off",
        description: "When the Wi-Fi hiccups during a call, both screens say Reconnecting and the phones look for a way through again for up to 30 seconds, so a short blip is a pause rather than a dropped call.",
        tryIt: "During a call, walk out of Wi-Fi range for a few seconds and back.",
        on: "android",
      },
      {
        title: "Send the connection log now",
        description: "In Developer mode, Connection log lists what hasn't been sent yet and has Send now, for something that should be looked at straight away. It still goes up on its own every 15 minutes.",
        tryIt: "Settings → Developer mode → Waiting to send.",
        on: "android",
      },
    ],
  },
  {
    version: "0.2.36",
    features: [
      {
        title: "Voice calls (test)",
        description: "Call a paired phone on the same Wi-Fi from the phone icon in its chat, with sound that stays on your Wi-Fi. It's a test: turn it on in Settings → Chats on both phones. If a call fails, only the call stops, the rest of the app keeps working, and what went wrong is sent to us. Each call leaves a line in the chat; tap it to call back.",
        tryIt: "Turn on Settings → Chats → Voice calls (test) on two paired phones, then tap the phone icon in their chat.",
        on: "android",
      },
    ],
  },
  {
    version: "0.2.35",
    features: [
      {
        title: "A file's menu fits in a narrow window",
        description: "On a share link's page, a photo's ⋯ menu in the first column opened off the left edge of a narrow window. It now opens toward the side with room.",
        tryIt: "Make the window narrow, open one of your share links, and tap ⋯ on the first photo.",
        on: "laptop",
      },
      {
        title: "Connection logs keep every line",
        description: "During the beta, a device never throws away a line of its connection log before the developer has it, even after days offline. Long lines are kept whole, and a busy day goes up in full.",
        tryIt: "Nothing to do: it happens on its own.",
      },
    ],
  },
  {
    version: "0.2.34",
    features: [
      {
        title: "Only chats you've talked in",
        description: "The chat list shows a paired device once something has been said or drafted with it. Your own chat and the Wi-Fi Lounge are always there. Searching a name still finds any paired device.",
        tryIt: "Open Chats: paired devices you haven't talked to yet no longer fill the list. Start one from Devices.",
      },
      {
        title: "Feel every tap",
        description: "Tabs, switches, menus, buttons and messages now give a light tap you can feel on every phone, including Samsung's: a firmer one for things that can't be undone, two quick taps when something's done and three when something goes wrong.",
        tryIt: "Switch tabs, open a chat's menu, or copy a message.",
        on: "android",
      },
    ],
  },
  {
    version: "0.2.33",
    features: [
      {
        title: "Restore connection",
        description: "When a paired device shows offline though it's right here, tap Restore connection: AirVite finds it again and sends everything that was waiting. It first points out what may be in the way, like a VPN, mobile data or being on a different network, with a way to fix it. If messages wait more than a minute, it tries once by itself.",
        tryIt: "Open Devices, tap +, then Restore connection.",
      },
      {
        title: "See when a message is on its way",
        description: "A message waiting to send shows a clock whose hand turns while AirVite is sending it right now, and stays still while it waits for the other device. Waiting messages keep their order and go by themselves once the device is back, even after a restart. On the phone, a message still waiting after a minute gets a Send again button beside it that tries at once and restores the connection, and one the other device couldn't take says Couldn't be delivered, with Send again to try once more. A file that didn't finish sending has Send again too.",
        tryIt: "Turn off Wi-Fi on a paired device, send it a message, wait a minute and tap Send again beside it.",
      },
      {
        title: "Phones keep in touch after a restart",
        on: "android",
        description: "A phone that restarts takes back its usual address, and one that moved is found at its new one, so messages no longer stay on the clock while both apps are open. A stream no longer turns stopped on the other phone when a file is busy for a moment.",
        tryIt: "Close AirVite on one paired phone, open it again and send a message from the other.",
      },
      {
        title: "Add files to a live link",
        description: "Your link's page has an Add tile at the end of its files: add photos, videos and files (and on the phone, a camera shot, a voice note or a picture from the Clipboard) and people with the link open see them straight away. Remove works from the grid too: press and hold a tile on the phone, or use its ⋯ on the laptop.",
        tryIt: "Open one of your live links and tap Add.",
      },
      {
        title: "Drafts come first",
        description: "Chats where you've started typing move up, right after pinned chats, so an unfinished message is never lost down the list.",
        tryIt: "Type something in a chat, go back, and find it near the top.",
      },
      {
        title: "Change your photo from your picture",
        description: "Open your picture full screen and the camera button in its header changes it, with your new photo showing there straight away. On the phone you now frame a new photo first: drag to move it, pinch or slide to zoom, as on the laptop.",
        tryIt: "Open your profile, tap your picture, then the camera button.",
      },
      {
        title: "Connection logs during the beta",
        description: "To fix connection problems faster, AirVite keeps a short record of how it connects (device names, Wi-Fi addresses and the network) and sends it in small batches while AirVite is in beta. It never includes your messages or files.",
        tryIt: "See Settings → About AirVite for what's sent.",
      },
    ],
  },
  {
    version: "0.2.32",
    features: [
      {
        title: "Share links look like a shared folder",
        description: "People opening your link see your note as the title, Save all at the top, and every photo, video and file in one grid or list, with Photos & videos and Files to narrow it down. Tap anything to preview it and move through the rest. Your own page for the link is laid out the same way, with the QR code a tap away.",
        tryIt: "Open one of your share links, switch between grid and list, then tap QR code.",
      },
      {
        title: "Change a link after you've made it",
        description: "Switch who can open a link or how long it lasts while it's live: making it private sends people back to waiting until you let them in, and a new time counts from now. Remove a file and it stops downloading at once. A link that has ended can be used again as a new link.",
        tryIt: "Open a live link, tap Change next to who can open it, and pick Only people you let in.",
      },
    ],
  },
  {
    version: "0.2.29",
    features: [
      {
        title: "Share links",
        description: "Turn photos, videos, files and a note into a link and a QR code that anyone on your Wi-Fi can open in their browser, no app needed. Everything stays on your device and is sent straight from it, encrypted, while the link is on. Choose who can open it (anyone with the link, or only people you let in) and how long it lasts, preview what you picked before it goes live, and paste from the Clipboard into the note. Stop a link at any time; your links show as a list or a grid with the time each has left.",
        tryIt: "Open Devices, tap Share files & text, add a photo and tap Create link, then scan the code with another phone.",
      },
      {
        title: "Share links open in any browser",
        description: "Someone without the app sees your note and files on a clean page: photos and videos to swipe through, songs and videos that play as they arrive, and Save all. Everything stays encrypted, and the AirVite opening plays while it connects.",
        tryIt: "Make a share link, then scan its code with a phone that doesn't have AirVite.",
      },
      {
        title: "Record a voice note for a link",
        on: "android",
        description: "A share link can hold a voice note recorded right there, full screen: pause and carry on, listen back in the app's player, then record more onto the end before you add it.",
        tryIt: "In a new link, tap Voice note, say something, tap play to listen, then Add to link.",
      },
      {
        title: "AirVite in the Mac Share menu",
        on: "laptop",
        description: "Share files to AirVite from Finder or Photos: pick a chat to send them to, or turn them into a share link.",
        tryIt: "Select a file in Finder, choose Share, then AirVite. If it isn't listed, tick AirVite under Share → Edit Extensions.",
      },
      {
        title: "Updates show up on their own",
        description: "A new version is offered as soon as you open AirVite or come back to it, with no need to check by hand. Later hides it until you next open the app.",
        tryIt: "When a new version is out, open AirVite and tap Update.",
      },
      {
        title: "Emoji and reactions",
        description: "Every message box has an emoji picker with search, skin tones and your recent ones, in the keyboard's place on the phone. Press and hold a message on the phone, or point at it on the laptop, to react with 👍 ❤️ 😂 😮 😢 or any emoji; tap a reaction to see who gave it. A message of a single emoji shows large, without a bubble.",
        tryIt: "Open a chat, tap the smiley in the message box, pick an emoji and send it; then hold a message and react to it.",
      },
      {
        title: "A simpler Devices tab",
        description: "Devices is one clean list. The + at the top invites a guest or joins with a link, and Share files & text sits at the foot. With no one nearby yet, device icons drift slowly around the logo and two steps say how to bring someone in.",
        tryIt: "Open Devices and tap the + at the top.",
      },
      {
        title: "Scan a QR code from Devices",
        on: "android",
        description: "The scan icon at the top of Devices opens the camera to join another device or a link from its QR code.",
        tryIt: "Open Devices, tap the scan icon at the top right and point it at another device's code.",
      },
      {
        title: "Phone size follows the window",
        on: "laptop",
        description: "Resizing the window away from phone size now turns phone mode off at once, instead of leaving it ticked.",
        tryIt: "Tick Phone Mode in the menu-bar icon's menu, then drag the window wider: the tick goes.",
      },
    ],
  },
  {
    version: "0.2.28",
    features: [
      {
        title: "Guests: videos play, Back stays in the chat",
        description: "Videos with sound now play on a guest's page instead of showing an error. The phone's Back gesture closes whatever is open on the guest page rather than leaving it, so guests no longer have to scan the QR again. With Developer mode on, a guest's new issue starts with a picture of the page, and the keyboard covers Save and Cancel instead of pushing them up.",
        tryIt: "Send a video with sound to a guest, open it there, then swipe back: the viewer closes and the chat stays.",
      },
    ],
  },
  {
    version: "0.2.27",
    features: [
      {
        title: "Only a group's maker can remove people",
        description: "A new group of paired devices is tied to its maker's key, and each removal is signed with it, so no other member can pretend to have made the group and remove someone. Members pass a removal on, so it reaches those not paired with the maker, and the chat says \"<maker> removed <name>\". Groups made before this update can't remove anyone; make a new group instead.",
        tryIt: "Make a group of three paired devices, open Group info and remove one: the third device's chat says who removed them.",
      },
      {
        title: "Remove old files on the laptop",
        on: "laptop",
        description: "Settings → Chats → Files has Remove old files, as on the phone: Never, 30, 90 or 180 days. Files others sent you older than that go from this computer only, checked every hour; the messages stay and say Removed to save space. Your own files and everyone else's copies stay.",
        tryIt: "Open Settings → Chats and pick a time under Remove old files.",
      },
      {
        title: "Remove old files keeps your own",
        on: "android",
        description: "Remove old files now takes only files others sent you, never your own, since a voice note or camera shot may have no other copy. It stays quick however long your chats get.",
        tryIt: "Open Settings → Chats and pick a time under Remove old files.",
      },
      {
        title: "Deleting files asks it's you",
        description: "In Settings → Storage, deleting old files, a chat's files, or lowering Keep at most now asks for your fingerprint, face or screen lock on the phone, and Touch ID, your password or Windows Hello on the laptop, before anything goes. A device with no lock set goes ahead after the usual confirm.",
        tryIt: "Open Settings → Storage, tap Delete old files, pick an age and confirm.",
      },
      {
        title: "Invite a guest",
        on: "android",
        description: "Anyone on your Wi-Fi can chat with your phone from their browser, no app needed: texts, photos, videos and files both ways, streamed straight from whoever shares them, and replies with quotes. Remove a guest from the chat menu to end their page; Clear chat empties it on their side too. Guest chats are sealed end to end, so only the two of you can read them, even though the browser's address bar says \"Not secure\", and the page says so.",
        tryIt: "Open Devices, tap the person icon at the top and let a friend scan the code.",
      },
      {
        title: "Guests watch videos as they come",
        description: "A guest's browser plays your videos and songs while they download, still encrypted end to end, however big they are, and jumps anywhere in them. On an iPhone, saving a file over 500 MB asks first, because it then travels unencrypted on the Wi-Fi.",
        tryIt: "Send a guest a long video and have them tap it: it starts in a moment and they can skip ahead.",
      },
      {
        title: "Guests wait for your answer",
        description: "When someone who's chatted with you before joins from a new browser, they wait until you say whether it's them. Closing the question no longer lets them in as someone new: it stays at the top of Chats until you answer, and on the phone in its own Guests notification.",
        tryIt: "Have a past guest scan a new code in another browser, close the question, then tap Answer at the top of Chats.",
      },
      {
        title: "Removed guests say so",
        description: "In a chat with a guest you've removed, \"<name> was removed\" shows where the message box was, so it's clear nothing more goes to them.",
        tryIt: "Remove a guest from their chat's menu and look at the bottom of the chat.",
      },
      {
        title: "Guests pick their own name",
        description: "A guest can change the name you see them by from their chat's menu. It shows at once in your Chats, Devices and their chat, and stays when they come back. Two guests can't share a name, and the page says so if it's taken.",
        tryIt: "As a guest, open the chat menu, tap Change your name and save a new one.",
      },
      {
        title: "Guests can edit any time, even offline",
        description: "Guests can edit their messages at any time, as in the app; deleting for everyone still works for two days. An edit or delete made while their Wi-Fi drops shows at once and goes through when they're back; if it can't, they're told.",
        tryIt: "As a guest, turn the Wi-Fi off, edit one of your messages, and turn it back on.",
      },
      {
        title: "Guest page: sharper screenshots, install help",
        description: "A screenshot opened from a guest's Issues list shows at full size. On an Android phone, tapping Install on the guest page now says what to do next: open the download, allow installing from the browser, and tap Install.",
        tryIt: "On an Android phone's guest page, tap Install.",
      },
      {
        title: "All your devices in one list",
        description: "Devices no longer splits into On AirVite and Nearby. Everything is in one list: the ones online now come first, then the ones that are offline. A device on your Wi-Fi you haven't connected with yet shows a small \"not on AirVite\" tag beside it, with Connect as before.",
        tryIt: "Open Devices with another phone or laptop on the same Wi-Fi.",
      },
      {
        title: "Save keeps a copy of a streamed file",
        on: "laptop",
        description: "Saving a file someone streamed to the laptop now keeps a copy in AirVite, as on the phone, so it stays after they stop sharing it. Its ring shows how far it's got; if they go away part-way, Save again carries on from where it stopped.",
        tryIt: "Stream a video from your phone to the laptop, then press Save beside it on the laptop.",
      },
      {
        title: "Search the whole chat",
        on: "laptop",
        description: "Searching a chat on the laptop now finds matches in all of its history, not only the messages already loaded, and jumps to each one, as on the phone.",
        tryIt: "Open a long chat, search for an old word and press Enter to step back through the matches.",
      },
      {
        title: "Search finds what was written",
        on: "laptop",
        description: "Searching a chat finds the words in its messages, as on the phone, and no longer turns up files just because their name matches.",
        tryIt: "Search a chat for a word that's only in a file's name: nothing comes up.",
      },
      {
        title: "Go to a page in a PDF",
        on: "laptop",
        description: "A PDF shows which page you're on in a small pill at the bottom, as on the phone; click it, type a page number and press Go to jump there. Pages sit a little apart with softly rounded corners, as on the phone.",
        tryIt: "Open a PDF of a few pages, click the \"1 / 8\" pill and go to the last page.",
      },
      {
        title: "Simpler PDF reader",
        on: "android",
        description: "The PDF reader's header no longer has a Share button, and a PDF that can't be opened now says why: its sender may be offline, or it may be damaged.",
        tryIt: "Open a PDF from a chat and look at the top bar.",
      },
      {
        title: "Lighter, steadier audio",
        on: "laptop",
        description: "Songs and voice messages no longer download the whole file just to draw their waveform, FLAC, WAV and MP3 files of every kind play in the chat, and a streamed song or video that couldn't be reached tries again by itself once its sender is back.",
        tryIt: "Play a song streamed from your phone, turn the phone's Wi-Fi off and on, and press play again.",
      },
      {
        title: "Crisp PDF zoom",
        on: "android",
        description: "PDFs stay crisp when you zoom in close, and a double-tap zooms in on the spot you tapped.",
        tryIt: "Open a PDF, pinch in on some small text and let go.",
      },
      {
        title: "Quieter stopped tiles",
        on: "android",
        description: "Photos and videos whose sender stopped sharing them before a preview came show a quiet still tile instead of loading for ever, and photos picked from Downloads show as pictures in the tray, without their file names.",
        tryIt: "Pick a photo from Files → Downloads and look at the tray.",
      },
      {
        title: "Steady through Wi-Fi changes",
        on: "android",
        description: "Switching Wi-Fi, a hotspot or a VPN no longer leaves the phone deaf to devices until it's restarted, and on a hotspot or a Wi-Fi without internet the phone knows which network it's on.",
        tryIt: "With a chat open, switch to another Wi-Fi and back, then send a message.",
      },
      {
        title: "Back where you were",
        on: "android",
        description: "Going back from a chat's info finds the chat just as you left it, at the same spot, with nothing blank or jumping, and the Files and Links tabs show placeholder rows while they load.",
        tryIt: "Scroll up in a long chat, tap its name, then go back.",
      },
      {
        title: "Big albums, ready at once",
        on: "android",
        description: "Songs in a big album play the moment it opens, and when another phone asks for your earlier messages, your albums show their full size right away.",
        tryIt: "Open an album with songs in it and play one near the end.",
      },
      {
        title: "Quieter stopped tiles",
        on: "laptop",
        description: "A photo or video that was stopped, or whose sender left, with nothing to show now sits still in its place instead of loading for ever, including album places still waiting for their photos. Stopped files and songs blur as on the phone, and a song stops with \"… stopped sharing it\" when its sender stops sharing it.",
        tryIt: "Ask someone to stop sharing an album before it has loaded, or while you play a song from it.",
      },
      {
        title: "Zips open from anywhere",
        on: "laptop",
        description: "A zip still on the phone or Lounge device that sent it opens in place without copying it first, and files of any size inside a zip open or save.",
        tryIt: "Stream a zip from your phone and tap View on the laptop.",
      },
      {
        title: "Tables on the laptop",
        on: "laptop",
        description: "CSV and TSV files open as a real table, as on the phone, with the heading row kept on top, numbered rows and number columns lined up on the right, in chats and inside zips.",
        tryIt: "Open a CSV someone sent you.",
      },
      {
        title: "Streamed previews size",
        on: "laptop",
        description: "Settings → Chats → Streamed previews sets how big photos and videos streamed to you are previewed before they're here: Small, Medium or Sharp, as on the phone. Tall photos streamed from a phone now get a sharp small picture instead of the whole file.",
        tryIt: "Set Streamed previews to Small and open a chat with a phone.",
      },
      {
        title: "Lighter Lounge pictures",
        description: "Photos and videos someone shares in the Wi-Fi Lounge show from a small picture instead of the whole file, so they appear sooner and use far less Wi-Fi.",
        tryIt: "Share a big photo in the Lounge from your phone and open the Lounge on the laptop.",
      },
      {
        title: "Invite a guest",
        on: "laptop",
        description: "Invite a guest shows a QR code anyone on your Wi-Fi can scan to chat with this computer in their browser, sealed end to end as on the phone. Guests show under Devices → Guests and in Chats, where you can clear their chat or remove them.",
        tryIt: "Press ⌘J (Ctrl+J on Windows) and scan the code with a phone.",
      },
      {
        title: "Guests get their chat back",
        description: "A guest whose browser forgot them can get their chat back: you're asked who's joining and pick them, or let them in as someone new.",
        tryIt: "Have a guest clear their browser's data and scan a new code.",
      },
      {
        title: "Returning guests are recognised",
        description: "A guest's code now opens our website for about a second, which remembers their browser and tells your phone or laptop who they are, so a returning guest gets their chat back without you being asked, even after an iPhone forgets the page or your address changes. Nothing they say or send goes there, and each host sees a different pass. No internet? Tap \"Show the offline code\" under the code.",
        tryIt: "Invite a guest, chat, close their tab and clear its site data, then have them scan a new code.",
      },
      {
        title: "Remove from a group",
        description: "Whoever made a group can now remove a device from it; the removed device keeps what was said, read only.",
        tryIt: "Open a group you made, go to Group info and tap Remove beside a member.",
      },
      {
        title: "Guests edit and delete",
        description: "Guests in a browser can edit or delete for everyone their own messages within two days, and your edits and deletes show on their page straight away.",
        tryIt: "Long-press one of your messages in a guest chat and edit it.",
      },
      {
        title: "HEIC photos for guests",
        description: "In the browser, HEIC photos from the phone or laptop show as photos, and Save still keeps the original.",
        tryIt: "Send an iPhone photo to a guest.",
      },
      {
        title: "Fresh start with AirVite",
        description: "This update clears chats, files, the Wi-Fi Lounge, clipboard history and backups on this device, once. Your settings and paired devices stay.",
        tryIt: "Open a chat with a paired device: it's empty and ready, with no need to pair again.",
      },
      {
        title: "LANDrop is now AirVite",
        description: "A new name and a new icon, an A and a V crossing, in green or purple. Your pairings and settings stay as they were.",
        tryIt: "Look for AirVite on your home screen, in the menu bar or in the system tray.",
      },
      {
        title: "Pick your icon, pick your colour",
        on: "android",
        description: "Settings → Appearance → App icon offers green or purple, and the app's colours follow the icon you pick. A new opening draws the A and V in when AirVite starts.",
        tryIt: "Open Settings → Appearance and tap the purple icon.",
      },
      {
        title: "Stream big files between phones",
        on: "android",
        description: "Send a copy, or stream from your phone: a streamed video plays at once on the other phone, read from yours, and you can stop sharing it any time. Settings → Chats sets whether files go as a copy or a stream.",
        tryIt: "Pick a video in a chat with a paired phone and swipe the pill to Stream.",
      },
      {
        title: "Stream between laptops and phones",
        on: "laptop",
        description: "Videos and photos a paired phone streams play on your laptop at once, read from the phone, with Save copy to keep them. Send your own as Copy or Stream: streamed, they play on the phone at once, read from where they are on your laptop with nothing copied, and you can stop sharing them any time. Moving or changing the file stops sharing it. Settings → Chats sets whether files go as a copy or a stream.",
        tryIt: "Pick a video in a chat with a paired phone and choose Stream above the message box.",
      },
      {
        title: "Hundreds of files at once",
        description: "Send hundreds of photos and files in one go: they go a few at a time, so nothing freezes, and files sent together show as one grid, pictures or not. On phones, what you send, save or download shows how far it's got in a notification.",
        tryIt: "Pick a hundred photos and PDFs together and send them.",
      },
      {
        title: "Know when streams stop",
        description: "When someone stops sharing streams or shares them again, an amber pill in the chat says \"3 media stream off\" and takes you to them; outside the chat, one notification says the same.",
        tryIt: "Stop sharing a streamed photo from the other device, then look at your chat.",
      },
      {
        title: "Files open the way you choose",
        description: "A file AirVite can't show asks first: open it with another app or save it, instead of downloading by itself. Links in Markdown files work, folder paths jump back in a tap, and Share in the PDF viewer shares the PDF.",
        tryIt: "Open a zip, go into a folder, then tap a part of the path under its name.",
      },
      {
        title: "See what's being picked",
        description: "With Live typing on for both of you, the chat's header says what the other person is about to send, like \"3 photos picked\" or \"20 files picked\", instead of just typing.",
        tryIt: "Turn on Settings → Chats → Live typing on both devices, then pick a few photos in your chat.",
      },
      {
        title: "Delete for me, and get it back",
        description: "Delete for everyone works on your own messages for 2 days. Delete for me works on any message and keeps it 30 days under the chat's ⋮ → Deleted for me, where you can restore it.",
        tryIt: "Long-press a message, tap Delete, then open ⋮ → Deleted for me.",
      },
      {
        title: "Wi-Fi Lounge files stay until you stop",
        description: "Files in the Wi-Fi Lounge are shared until you stop sharing them, with no end date to pick. Phones can send voice notes there, and tapping the Lounge's name shows who's here and what's been shared.",
        tryIt: "Share a photo in the Wi-Fi Lounge, long-press it and tap Stop sharing.",
      },
      {
        title: "Laptops in phone groups",
        description: "A laptop can make a group of its paired phones and laptops, or be in one made on a phone: texts, replies, files and edits reach everyone in it, sealed between each two. Add devices, rename it, change its icon, see who's typing, and leaving keeps the chat to read until you delete it.",
        tryIt: "On a laptop, tap New group and pick a paired phone.",
      },
      {
        title: "The Wi-Fi Lounge, read from the phone",
        on: "laptop",
        description: "A phone's photos and videos in the Wi-Fi Lounge show as an album with sharp previews and play straight from the phone, and PDFs and text files open with View, all without keeping a copy until you Download.",
        tryIt: "Share photos in the Wi-Fi Lounge from a phone and open one on the laptop.",
      },
      {
        title: "Drafts and Forward, as on the phones",
        on: "laptop",
        description: "What you type and the files you pick stay as a chat's draft, even after a restart, and the chat list says Draft. Forward opens the chat you pick with the files in its message box, to add a caption first.",
        tryIt: "Pick a photo in a chat, switch chats and come back.",
      },
      {
        title: "Phone mode",
        on: "laptop",
        description: "Turn the AirVite window into a phone: the same screens as the phone app, kept on top of your other windows. ⌥⌘A (Ctrl+Alt+A on Windows) switches it on and off from any app.",
        tryIt: "Press ⌥⌘A, or pick Phone mode from the ⋮ menu above your chats.",
      },
      {
        title: "Every Wi-Fi's Lounge in one place",
        description: "Once you've used the Wi-Fi Lounge on two Wi-Fis, its Wi-Fi pill offers All Wi-Fis: every Lounge you've been in, read together. Messages from other Wi-Fis are there to read; your pick is remembered.",
        tryIt: "Open the Wi-Fi Lounge and tap the Wi-Fi name under its title.",
      },
      {
        title: "Music and audio files",
        on: "laptop",
        description: "An audio file plays in its own card with a moving waveform, and opens to a full-screen player, as on the phone.",
        tryIt: "Send a song or a recording to a chat and press play.",
      },
      {
        title: "Look inside a zip",
        on: "android",
        description: "Tap a zip to see what's in it without unpacking: photos and videos show their pictures, chips filter by kind and stay on top as you scroll, and Sort orders by name, kind or size. Every zip shows as a zipped folder.",
        tryIt: "Send a zip to Message yourself and tap it.",
      },
      {
        title: "Big albums and long videos, at once",
        on: "android",
        description: "An album of thousands of photos opens in a moment, videos start sooner and use less memory, and a video an hour or longer shows its length as 1:52:35.",
        tryIt: "Open a big album, or a long video, in a chat.",
      },
      {
        title: "Small things",
        on: "laptop",
        description: "In the laptop app, text or a picture you just copied is offered above the message box to send in one click. The chat list, Settings → Notifications and Storage look as on the phone; copying a message's text offers Copy or Save as .txt. Chat info has a Links tab; Devices has a search; typing wifi finds the Lounge; files look like pages in their type's colour; zips open inside AirVite; a photo or video full screen says who sent it and when, and a video's Details show its size and length.",
        tryIt: "Open a chat's info, or a zip someone sent you.",
      },
      {
        title: "Keep your storage in check",
        description: "Settings → Storage → Keep at most removes the oldest photos, videos and zips others sent once you pass the limit. Nothing is removed until you choose one.",
        tryIt: "Open Settings → Storage.",
      },
      {
        title: "Floating bubble and quick send",
        on: "android",
        description: "Keep AirVite in a bubble at the edge of the screen. A screenshot you just took, or text or a picture you just copied, is offered above the message box to send in one tap.",
        tryIt: "Turn on Settings → Chats → Floating bubble, or take a screenshot and open a chat.",
      },
      {
        title: "Drafts and hands-free voice notes",
        on: "android",
        description: "What you type, pick or record stays as a draft when you leave a chat, even after a restart. Tap the mic to record without holding it, and listen before you send.",
        tryIt: "Start typing in a chat, leave it and come back.",
      },
      {
        title: "Small things",
        on: "android",
        description: "Photos and videos show their preview at once; files look like pages in their type's colour; zips open inside the app; videos turn sideways with the phone and scroll up to their details; unread counts and filters are clearer; tap a group's picture in Group info to change it; names in groups read clearly in both themes.",
        tryIt: "Open a chat with photos and files.",
      },
      {
        title: "Your code on your hotspot too",
        on: "android",
        description: "When your phone is on a Wi-Fi and gives out a hotspot at the same time, its code and its guest invite can show either one, so devices on your hotspot can join as well.",
        tryIt: "Turn on your hotspot while on Wi-Fi, open Connect and pick This phone's hotspot.",
      },
      {
        title: "Pair from a guest invite",
        on: "android",
        description: "Scanning a guest invite in the app now offers Pair instead, which pairs you with the device that made it.",
        tryIt: "Open Connect, tap Scan and scan someone's guest invite.",
      },
      {
        title: "Stopped songs stop",
        on: "android",
        description: "A song someone stops sharing while you listen now stops wherever it plays, in its bubble, an album or the mini player, and says who stopped it. A copy you saved keeps playing.",
        tryIt: "Play a song someone streams to you and ask them to stop sharing it.",
      },
    ],
  },
  {
    version: "0.2.26",
    features: [
      {
        title: "Wi-Fi names, not addresses",
        on: "laptop",
        description: "macOS and the newest Windows only tell apps the Wi-Fi's name with Location access. Allow it from the Wi-Fi Lounge and the Lounge shows the Wi-Fi's name instead of its router's address. LANDrop never reads where you are.",
        tryIt: "Open the Wi-Fi Lounge, tap the Wi-Fi's name and tap Allow.",
      },
      {
        title: "Quitting is tidy",
        on: "laptop",
        description: "LANDrop closes its server and history before it quits, and closing it is no longer reported as a crash.",
        tryIt: "Quit LANDrop from the menu bar and open it again.",
      },
    ],
  },
  {
    version: "0.2.25",
    features: [
      {
        title: "See which Wi-Fi's Lounge you're in",
        on: "laptop",
        description: "The Wi-Fi Lounge shows the Wi-Fi's name. On the computer running LANDrop, tap it to read the Lounge of a Wi-Fi you were on before.",
        tryIt: "Open the Wi-Fi Lounge and tap the Wi-Fi's name.",
      },
      {
        title: "A clearer Settings",
        on: "android",
        description: "Settings is one list in three groups, each row saying what's inside and how it's set. Clipboard settings has its own page.",
        tryIt: "Open Settings.",
      },
      {
        title: "Filter your clipboard",
        on: "android",
        description: "Narrow Clipboard by type, by who shared it and by when. Each pick applies at once, and Clear all undoes them.",
        tryIt: "Open Clipboard and tap the filter beside search.",
      },
      {
        title: "Groups show who's typing and who's read",
        on: "android",
        description: "A group says who is typing, and a message's info lists who has read it. Leaving a group keeps its chat, read only, until you delete it.",
        tryIt: "Type in a group from another phone, or long-press your message and tap Info.",
      },
      {
        title: "Cancel a message before it goes",
        on: "android",
        description: "A message still waiting to send can be cancelled, and it never arrives.",
        tryIt: "Send while the other device is away, long-press the message and cancel it.",
      },
      {
        title: "A keypad for joining with a link",
        on: "android",
        description: "Join with a link has its own keypad, with the colon, Delete and Paste for a copied link.",
        tryIt: "Open Devices, tap the link icon and paste the link under another device's code.",
      },
      {
        title: "Small things",
        on: "android",
        description: "Pull down in Devices to look again. Tap a profile picture to see it full screen, or a photo to hide the bars. On mobile data, Devices says so.",
        tryIt: "Pull down on Devices.",
      },
    ],
  },
  {
    version: "0.2.24",
    features: [
      {
        title: "Told when an update is out",
        on: "android",
        description: "A quiet notification says when a new LANDrop is out, even with the app closed. Tap it to see what's new and update.",
        tryIt: "Allow notifications and wait for the next release.",
      },
      {
        title: "Long Wi-Fi names fit",
        on: "android",
        description: "A long network name in Devices goes over two lines, and one still too long has an arrow that shows all of it.",
        tryIt: "Open Devices on a Wi-Fi with a long name.",
      },
      {
        title: "Your own chat is under Private",
        on: "android",
        description: "The chat with yourself shows under Private now, and Groups shows only the Wi-Fi Lounge and your groups.",
        tryIt: "Open Chats and tap Private.",
      },
    ],
  },
  {
    version: "0.2.23",
    features: [
      {
        title: "Clipboard entries open full screen",
        description: "Tap an entry to see all of it, or the picture large, with Copy there. Pictures show whole in the list, and Share turns to Shared at once.",
        tryIt: "Open Clipboard and tap an entry.",
      },
      {
        title: "A new Storage page",
        on: "android",
        description: "See at a glance what's using space, chat by chat, and free it up with a tap.",
        tryIt: "Open Settings → Storage.",
      },
      {
        title: "Paste your recovery key",
        on: "android",
        description: "Unlocking a backup takes the key out of whatever you paste, even the whole message it was saved in, and clears it from the clipboard after. A recovery key is never kept in your clipboard history.",
        tryIt: "Restore a locked backup and tap Paste recovery key.",
      },
      {
        title: "Copy or save messages as a file",
        description: "Hold a message and tap Copy at the top: copy its words, or save them as a .txt to attach where pasting that much isn't allowed, like WhatsApp, Slack or Gmail. Info moved under ⋮.",
        tryIt: "Hold a message and tap Copy at the top.",
      },
      {
        title: "Answer history requests in the chat",
        on: "laptop",
        description: "A request for your chat history shows at the top of that chat, and its notification has Allow and Decline right on it. Tap a paired device in Devices to open its chat.",
        tryIt: "Ask for history from a paired phone.",
      },
      {
        title: "A clearer Diagnostics page",
        on: "laptop",
        description: "Wi-Fi and Bluetooth at a glance, then a card per device. Tap one to see its addresses and when each last worked.",
        tryIt: "Open Settings → Diagnostics.",
      },
      {
        title: "Save and share your code",
        on: "android",
        description: "Save your QR code to the Gallery or share it as a picture. A code picked from the Gallery says what it found.",
        tryIt: "Open Connect → My code.",
      },
      {
        title: "Tidier chats",
        on: "android",
        description: "Runs of notes fold into one line you can tap open, and No messages yet no longer covers them. The photo viewer follows light and dark mode.",
        tryIt: "Open a chat with several notes in a row.",
      },
      {
        title: "Fixes",
        description: "A Mac no longer shows \"LANDrop hit a problem\" when it changes network or joins a hotspot. Copying from Shared shows in Copied here. On the phone, the chat menu no longer has Close chat (the back arrow does the same). The phone's QR scanner shows the camera and reads codes again on phones where it stayed black. A group says plainly when a member, such as a laptop, can't join groups yet. Saving several files on a laptop no longer asks about a zip. On the phone, backup stays on after a restore, Storage frees old files from one card, the album filter applies on tap, and nearby devices are reached over the Wi-Fi even when the phone uses mobile data for the internet. The Wi-Fi Lounge on the phone shows this Wi-Fi's messages first, with a small picker for others. An Android phone's browser is sent to the Android app. Runs of notes fold into one line on laptops too, and an album deleted for everyone shows as one line.",
        tryIt: "Join a hotspot from the Mac with LANDrop open.",
      },
    ],
  },
  {
    version: "0.2.22",
    features: [
      {
        title: "Android updates itself from the internet too",
        on: "android",
        description:
          "About LANDrop on the phone now finds a newer version on GitHub as well as on a laptop nearby, downloads it and installs it, with what's new in it a tap away. A laptop here is still used first: it's quicker and needs no internet.",
        tryIt: "On the phone, open Settings → About LANDrop.",
      },
      {
        title: "Release notes that are easy to read",
        on: "laptop",
        description: "What's new lists the new things by name, each with its own icon. Pick one to see what it does and how to try it.",
        tryIt: "On a laptop, open Settings → About LANDrop → What's new.",
      },
      {
        title: "What's new, easy to read",
        on: "android",
        description:
          "What's new opens full screen, a card for each new thing with its own icon and a line on it. Tap one for the whole story and how to try it. A newer version is offered on its own a few seconds after the app opens.",
        tryIt: "Open Settings → About LANDrop → What's new in this version.",
      },
      {
        title: "@mentions in groups and the Wi-Fi Lounge",
        description:
          "Type @ to pick someone from who's in the chat, with their picture, from a list that floats over the messages. Two people with the same name are told apart by their pictures. Their name shows in its own colour as you type it and in the message, and a mention of you stands out, with a notification that says you were mentioned. Tap a name to open your chat with them (if two share it, pick which one), or see who they are, connect while they're on your Wi-Fi, and the groups you share.",
        tryIt: "In a group, type @ and pick a name.",
      },
      {
        title: "Share copied pictures through the clipboard",
        description:
          "Copy a picture or a screenshot and it's kept in Clipboard history on your laptop or phone, next to copied text. Share it, and every device you share text with gets the picture itself, ready to paste anywhere. Between paired devices it travels sealed. Pictures over 10 MB are made smaller first.",
        tryIt: "Take a screenshot to the clipboard, open Clipboard and press Share on it.",
      },
      {
        title: "Developer mode on laptops, for testing",
        on: "laptop",
        description:
          "As on Android: Settings → Developer mode keeps the app's log, writes down crashes, and adds a floating button, which you can drag to either side, to report a problem point by point with a screenshot of the window, or a recording of it of up to half a minute. The issues list shows every device's reports, with filters for where each stands, when it was written and which device wrote it. Reports go to LANDrop's public GitHub repo, so only turn it on if you're helping test.",
        tryIt: "Turn on Developer mode in Settings and click the floating button.",
      },
      {
        title: "See which Wi-Fi you're on",
        description:
          "On the phone, Devices is titled with the Wi-Fi you're on, so you can tell at a glance whether a device is on the same network; your hotspot and no Wi-Fi show too. On a Mac it says whether you're on a Wi-Fi.",
        tryIt: "Open Devices.",
      },
      {
        title: "Live typing is on",
        description:
          "See words as they're typed, on phones, laptops and browsers. Anyone who turned it off keeps it off.",
        tryIt: "Start typing to a paired device and watch their screen. Turn it off in Settings → Chats.",
      },
      {
        title: "A tidier Devices list on the phone",
        on: "android",
        description:
          "Hold a device to remove it; its chat stays in Chats. Devices not seen for two days fold into Not seen lately, and nobody shows online after you change Wi-Fi unless they answer where you are now.",
        tryIt: "Open Devices and hold a device.",
      },
      {
        title: "Smoother on Android",
        on: "android",
        description:
          "Photos load on a soft shimmer and stay ready while the app is open. Swiping back closes a screen at once, and search and filters stay put while the list scrolls under them.",
        tryIt: "Open a chat with photos, go back, and open it again.",
      },
      {
        title: "Laptops on a VPN or back on Wi-Fi",
        on: "laptop",
        description:
          "With a VPN on, the QR code and link show the laptop's Wi-Fi address, which phones can reach. Waiting messages go the moment the laptop is back on Wi-Fi.",
        tryIt: "Turn on a VPN and open the laptop's QR code.",
      },
      {
        title: "Group chats on Android",
        on: "android",
        description:
          "Make a group of paired phones, no laptop needed. Each message is sealed for each member, so everyone in the group should be paired with each other. Group info shows who's in, and lets you rename, add devices or leave.",
        tryIt: "In Chats, tap New group, pick two paired phones and create it.",
      },
      {
        title: "Save many files at once",
        description:
          "On a laptop, Save puts every file straight into Downloads, or into one folder you can name, with no dialog per file. On Android, select files and tap Download.",
        tryIt: "Select a few photos in a chat, tap Save and choose In one folder.",
      },
      {
        title: "Know when the laptop's Wi-Fi drops",
        on: "laptop",
        description:
          "The laptop's window shows a slim pill while it switches networks or has no Wi-Fi, and says when it's back. On a Mac sharing its internet as a hotspot, the QR window has a code for phones on the hotspot.",
        tryIt: "Turn the laptop's Wi-Fi off for a moment.",
      },
      {
        title: "Share LANDrop without the internet",
        on: "laptop",
        description:
          "A friend on your Wi-Fi can install LANDrop straight from your laptop: the Android app, and the Mac or Windows installer your laptop last updated with. Anything it doesn't have links to GitHub.",
        tryIt: "Open Add a device, choose Get LANDrop, and have a friend scan the code.",
      },
      {
        title: "Your chats survive Clear storage on the phone",
        on: "android",
        description:
          "The Android app keeps an encrypted backup in Documents/LANDrop, one file per phone. After Clear storage or a reinstall, a Restore screen offers your chats back, or a fresh start. Restoring opens Android's folder picker at LANDrop's own folder; the app reads nothing else.",
        tryIt: "Clear LANDrop's storage in the phone's Settings, open it, and tap Restore my chats.",
      },
      {
        title: "Backup lock",
        on: "android",
        description:
          "Lock the backup with a recovery key only you keep. Nothing goes online: lose the key and the backup can't be opened. Showing the key again or turning the lock off asks for your fingerprint or screen lock.",
        tryIt: "Open Settings → Backup lock on the phone.",
      },
      {
        title: "A network pill on the phone",
        on: "android",
        description:
          "A slim pill at the top says when the Wi-Fi is switching, when there's no Wi-Fi or only mobile data, and when you're back. Messages written meanwhile wait and go on their own once you're back on Wi-Fi, even with the app closed.",
        tryIt: "Turn the phone's Wi-Fi off, send a message, and turn it back on.",
      },
      {
        title: "Chat over your phone's hotspot",
        on: "android",
        description:
          "Turn on the phone's hotspot and another phone or a laptop can join it and use LANDrop just like on a Wi-Fi: paired chats carry on and the Wi-Fi Lounge works.",
        tryIt: "Turn on your phone's hotspot, join it from another device, and send a message.",
      },
      {
        title: "Fixes",
        description:
          "No crash after a change of Wi-Fi or a hotspot, or when Nearby devices is turned down. An error in the app's background work no longer closes it. No burst of Lounge notifications after a restore. Only whoever shared a clipboard entry can stop sharing it. Mark all read in Notifications sticks. A laptop's update window keeps to a few lines. An Android phone opening LANDrop in its browser is pointed to the app. On the phone, something you copied is offered as a small Tap to paste pill, once per copy.",
        tryIt: "Switch Wi-Fi networks with the app open.",
      },
    ],
  },
  {
    version: "0.2.18",
    features: [
      {
        title: "Chat between your phone and a laptop's browser guests",
        on: "android",
        description:
          "Someone using LANDrop in a browser on a laptop, from its QR code say, can now chat with a phone paired with that laptop: texts, replies, files and voice notes, both ways. The laptop passes them on, so these chats are not end-to-end encrypted, and both sides are told so.",
        tryIt: "Scan a laptop's QR code with another phone's browser, then open Devices on your paired Android phone and find them under Via your laptop.",
      },
      {
        title: "Tap a face in the Wi-Fi Lounge",
        description:
          "Tap someone's face in the Lounge to reach them: your chat with a paired device, a request to connect with a LANDrop nearby, or a note when they're in a browser.",
        tryIt: "Open the Wi-Fi Lounge and tap a face.",
      },
      {
        title: "Picking files on the phone",
        on: "android",
        description:
          "Pick as many photos as the phone allows. A long row shows the first few and a View all card that opens them in a grid, where you can preview, add more, or select some to remove. Picked text, code, PDFs and zips open in LANDrop's own viewer.",
        tryIt: "Attach lots of photos in a chat on the phone and tap View all.",
      },
      {
        title: "Fixes",
        description:
          "Upright photos no longer lose their top and bottom on the phone. Laptops say Delivered as soon as a paired device has a message. Files arriving on the phone just show their progress, not \"waiting to send\".",
        tryIt: "Send a portrait photo from the phone.",
      },
      {
        title: "Developer mode on Android, for testing",
        on: "android",
        description:
          "Settings → Developer mode keeps the app's log, writes down crashes, and adds a floating button to report a problem point by point with screenshots. Reports go to LANDrop's public GitHub repo, so only turn it on if you're helping test.",
        tryIt: "Turn on Developer mode in the phone's Settings and tap the floating button.",
      },
    ],
  },
  {
    version: "0.2.17",
    features: [
      {
        title: "A camera of LANDrop's own on Android",
        on: "android",
        description:
          "Attach, then Camera, opens LANDrop's own camera: switch between Photo and Video, flip to the front camera, and selfies come out the way you saw them, not flipped.",
        tryIt: "Open a chat on the phone, tap + then Camera, and take a selfie.",
      },
      {
        title: "Videos play on the phone",
        on: "android",
        description:
          "Videos open in the phone's player and really play, with seeking, skipping and sound, and every video shows its own picture in the chat instead of a stand-in.",
        tryIt: "Send yourself a video on the phone and tap it.",
      },
      {
        title: "Your phone listed once, and the app offered right away",
        on: "laptop",
        description:
          "Opening LANDrop in an Android browser, from the QR code say, offers the Android app straight away. Once that phone's app is paired, a computer lists the phone once, as the app, not again as its browser. The Android app is also much smaller to download.",
        tryIt: "Scan the computer's QR code with an Android phone.",
      },
    ],
  },
  {
    version: "0.2.16",
    features: [
      {
        title: "Pair with any LANDrop, laptop or phone",
        description:
          "Tap Connect on a device in Devices; the other person taps Accept, like AirDrop, and you share one private chat. Everything between paired devices is sealed so only those two can read it, messages sent while one is away arrive when it's back, each shows Online, Connecting… or Offline, and they find each other even where the Wi-Fi hides them, over Bluetooth if need be. Ask a paired device for your history if you lost it. To start this fresh, the first run of this version clears old LANDrop data once.",
        tryIt: "Open Devices, find another LANDrop (under Nearby on the phone) and press Connect.",
      },
      {
        title: "LANDrop for Android, rebuilt as a real app",
        on: "android",
        description:
          "The Android app is now a LANDrop of its own, not a web page: it pairs with laptops and phones, keeps its own chats, shares the clipboard, joins the Wi-Fi Lounge, notifies you while closed, and records voice notes: hold the mic to record, slide up to lock, slide left to throw it away. Photos and videos save straight to the Gallery.",
        tryIt: "Take the update the app offers, open a paired chat and hold the mic.",
      },
      {
        title: "Albums, and saving many at once",
        description:
          "Photos and videos sent together show as one album. Tap it to see them all, pick some, or press Download all. Save them as separate files, in one folder or as a zip, always the originals at full quality. On the computer, choose where they go; LANDrop remembers.",
        tryIt: "Send a few photos together, then tap the album and press Download all.",
      },
      {
        title: "Files in the Wi-Fi Lounge",
        description:
          "Drop a file in the Lounge and everyone on the Wi-Fi gets its card, with a small preview for photos and videos. It comes from your device only to those who tap Download, picks up where it stopped, and waits for you if you're away. Choose how long it stays available, and stop sharing any time.",
        tryIt: "Open the Wi-Fi Lounge and drop a photo into it.",
      },
      {
        title: "Edit what you sent",
        description:
          "Edit your own message and it changes for everyone, marked Edited. When others edit messages in a chat, a pill says how many and takes you to each one.",
        tryIt: "Hold or right-click one of your messages and choose Edit.",
      },
      {
        title: "A chat with yourself",
        description:
          "Notes, links and files you keep for yourself, in a chat with your own face at the top of the list. What's there stays on this device.",
        tryIt: "Open the chat with your own name and send yourself a note.",
      },
      {
        title: "See who copied your message",
        description:
          "In private and paired chats, Message info lists each person with a tick for read, delivered or not yet, and how often they copied your words or picture. Only you see it.",
        tryIt: "Send a message, let the other side copy it, then open its Info.",
      },
      {
        title: "Storage, faces and group icons",
        description:
          "Settings shows what LANDrop keeps and lets you free up space. Pick from twenty more animal faces, and give groups one of 24 icons that every member sees. LANDrop is also lighter on battery when nothing is happening.",
        tryIt: "Open Settings and look at Storage.",
      },
    ],
  },
  {
    version: "0.2.15",
    features: [
      {
        title: "Phones come back as themselves",
        description:
          "A phone that returns with its browser data cleared, from another browser, or after the Home Screen app was re-added is recognised on the same Wi-Fi and gets its name and chats back, instead of joining as a new device.",
        tryIt: "On your phone, clear the browser's data for LANDrop, then scan the QR code again.",
      },
      {
        title: "LANDrop for Android",
        description:
          "An Android app, installed straight from your computer. It finds the computer on the Wi-Fi by itself, even after the router restarts, stays the same device even if you reinstall it, and offers its own updates with one tap.",
        tryIt: "Open LANDrop in Chrome on an Android phone, go to Settings and press Install app.",
      },
      {
        title: "iPhones keep their place, and come back with Face ID",
        description:
          "On iPhone, LANDrop moves to your computer's .local name, which still works after the router gives the computer a new address. Turn on Restore with Face ID, and a new iPhone, or one whose data was cleared, can become the same device again with one look.",
        tryIt: "On your iPhone, open LANDrop's Settings and press Restore with Face ID.",
      },
      {
        title: "See who's typing, and what",
        description:
          "Chats show “typing…”, or who is typing in a group, and what someone has picked to send. Turn on Live typing to see each other's messages as they're written, with others who turned it on too. With it off, nobody sees what you write before you send it.",
        tryIt: "Settings → Chats → Live typing.",
      },
      {
        title: "Alerts",
        description:
          "A new tab tells you when a device joins, someone copies what you shared, or a shared entry is taken back, even if you were away. Tap one to go straight to it. Computers show these as notifications too.",
        tryIt: "Open the Alerts tab.",
      },
      {
        title: "Notifications on Android",
        description:
          "The Android app shows new messages and alerts even when it's closed, straight from your computer on the Wi-Fi, with no internet needed. Tap one to open that chat.",
        tryIt: "Open the Android app and allow notifications when it asks.",
      },
    ],
  },
  {
    version: "0.2.14",
    features: [
      {
        title: "Clipboard",
        description:
          "A new tab keeps what you copied on the computer, so you can find it again later. It stays on that computer; passwords are skipped. Share any entry and every device on the Wi-Fi can copy it.",
        tryIt: "Copy some text on the computer, open the Clipboard tab and press Share on it.",
      },
      {
        title: "Share automatically",
        description: "Choose kinds of text to share as soon as they're copied: links, emails, phone numbers, colours, or text with words you pick. All off until you turn them on.",
        tryIt: "Open the Clipboard tab, press the cog, and open Share automatically.",
      },
      {
        title: "See who copied it",
        description: "Your shared entries show which devices copied them and when, with a button to message them.",
        tryIt: "Share an entry, copy it on your phone, then press the eye icon on it in Shared.",
      },
      {
        title: "Your LANDrop at a glance",
        description: "The welcome screen shows messages sent, files shared and devices online, counting up live.",
        tryIt: "Press the LANDrop logo at the top left.",
      },
      {
        title: "A new QR screen",
        description: "The join QR code opens beside your chats, with a fresh design and a count of how many times it's been scanned.",
        tryIt: "Press the QR icon on the left.",
      },
      {
        title: "Know why you can't connect",
        description: "When a phone can't reach LANDrop, a bar says why, like being on mobile data, and what to do.",
        tryIt: "Turn off Wi-Fi on your phone with LANDrop open.",
      },
      {
        title: "Swipe for message actions",
        description: "Swipe a message left to reply, copy, forward and more, in a redesigned actions sheet.",
        tryIt: "Swipe any message in a chat to the left.",
      },
    ],
  },
  {
    version: "0.2.13",
    features: [
      {
        title: "Computers in your own chat list",
        description:
          "Chats with a computer you joined now sit in your own chat list, kept in your own history on both computers. A laptop icon marks other computers, and a phone icon marks devices on your LANDrop. Messages sent while the other computer is asleep arrive when it wakes.",
        tryIt: "Open Devices, press Join on another computer, and once they accept, message them from Chats.",
      },
      {
        title: "Stream to other computers",
        description: "Choose to stream files to a computer you joined instead of copying them. They open at once and leave the chat when you go offline.",
        tryIt: "Open Settings → Chats and turn on Stream files to other computers.",
      },
      {
        title: "Search a chat",
        description: "Find any message or file name in a chat. See how many match, and jump between them with the arrows.",
        tryIt: "Open a chat and press the search icon at the top.",
      },
      {
        title: "Media and files",
        description: "See every photo, video and file shared in a chat in one place.",
        tryIt: "Open a chat and tap its name at the top.",
      },
      {
        title: "Open PDFs, text and code",
        description: "PDFs, text files, Markdown and code open right in LANDrop, with no download needed.",
        tryIt: "Tap a PDF or a .txt, .md or code file in a chat.",
      },
      {
        title: "Streamed files are marked",
        description: "A streamed file now shows a small icon instead of sparkles. Tap it to see what streamed means.",
        tryIt: "Send a file over 500 MB, then tap the icon on it.",
      },
      {
        title: "Streamed files stay in the chat",
        description:
          "When whoever streamed a file goes offline, it stays in the chat marked offline instead of vanishing. Back online, they can share it again, and everyone in the chat hears it's back.",
        tryIt: "Stream a file, close LANDrop on that device, open it again and press Share again on the file.",
      },
      {
        title: "Notifications open the message",
        description: "Clicking a LANDrop notification now opens that chat right at the message, not just the window.",
        tryIt: "With LANDrop in the background, have someone send you a message, then click the notification.",
      },
      {
        title: "One place for the QR code",
        description: "The QR code that lets devices join now has one home: the left strip on a computer, the top of Chats on a phone.",
        tryIt: "Press the QR icon on the left, or at the top of Chats on your phone.",
      },
      {
        title: "See photos and videos as they send",
        description: "A photo or video you send shows in the chat straight away, with a ring beside it counting up to 100% while it uploads.",
        tryIt: "Send a big video and watch the ring beside it.",
      },
      {
        title: "A video player that matches LANDrop",
        description: "Videos play with LANDrop's own controls: a seek bar in your accent colour that shows what has loaded, 10-second skips, sound and full screen.",
        tryIt: "Open a video, then try Space to pause, J and L to skip, M to mute and F for full screen.",
      },
      {
        title: "Stream just this file",
        description: "Before you send, choose for each file whether it uploads or streams from your device, whatever Settings says. Files too big to upload always stream.",
        tryIt: "Attach a file and press the stream icon beside its name before sending.",
      },
      {
        title: "About LANDrop in Settings",
        description: "See which version and build you're running, open its release notes any time, and on the computer running LANDrop, download and install a new version right there.",
        tryIt: "Open Settings → About LANDrop.",
      },
      {
        title: "Updates on their own",
        description: "New versions download in the background on Mac and Windows. A banner offers Restart; if you'd rather not, LANDrop updates the next time it opens.",
        tryIt: "Open Settings → About LANDrop and check Update automatically is on.",
      },
    ],
  },
  {
    version: "0.2.12",
    features: [
      {
        title: "Join brings them to you",
        description: "Joining another computer now asks it to join your LANDrop. Once they accept, they appear in your chats, and you never leave your own screen.",
        tryIt: "Open Devices, find the computer under Other LANDrop computers and press Join.",
      },
      {
        title: "Stream everything",
        description: "Choose whether small files are copied to this computer or every file streams live from yours. Streamed files open at once and leave the chat when you go offline.",
        tryIt: "Open Settings → Chats and turn off Upload files under the size limit.",
      },
      {
        title: "Problems explained, not crashes",
        description: "If the disk fills up or something blocks LANDrop's history folder, LANDrop keeps running and tells you what to do. If it keeps happening, report it in one click.",
        tryIt: "Nothing to do. If a problem ever appears, press Report This Problem.",
      },
    ],
  },
  {
    version: "0.2.11",
    features: [
      {
        title: "Laptops that find each other",
        description: "Other computers running LANDrop on your Wi-Fi now show up in Devices. Join one to chat and send files with it, no QR code needed.",
        tryIt: "Open LANDrop on two computers on the same Wi-Fi, then Devices → On LANDrop → Join.",
      },
      {
        title: "Join with a link",
        description: "If a computer isn't found on its own, copy its link and paste it on the other one.",
        tryIt: "Tap the copy button at the top of Devices, then on the other computer choose Join with a link.",
      },
      {
        title: "Everything on your Wi-Fi",
        description: "Not on LANDrop lists the router, phones and computers that haven't joined yet, with their names where they share one. Name any of them yourself.",
        tryIt: "Open Devices → Not on LANDrop and tap the pencil next to a device.",
      },
      {
        title: "One phone, one entry",
        description: "A phone's different browsers now count as one device. If the same phone still shows twice, merge the entries.",
        tryIt: "Open Devices → On LANDrop → Merge and tick the entries that are the same phone.",
      },
    ],
  },
  {
    version: "0.2.7",
    features: [
      {
        title: "Anonymous usage statistics",
        description: "Once a day LANDrop sends a few counts: its version, whether this is a Mac or PC, and how many devices joined. Never a message, a file or a name.",
        tryIt: "Turn it off any time in the LANDrop menu with Share Anonymous Usage Statistics, or choose What Is Shared.",
      },
    ],
  },
  {
    version: "0.2.5",
    features: [
      {
        title: "Updates without leaving LANDrop",
        description: "Check for Updates now downloads the new version here, with progress at the top of the window, then restarts into it.",
        tryIt: "Open the LANDrop menu and choose Check for Updates.",
      },
      {
        title: "Pins everyone in the chat can see",
        description: "A pinned message shows on both devices in a private chat or group. Pinning chats to the top of your list stays your own choice.",
        tryIt: "Press and hold a message and choose Pin, then look at the other device.",
      },
      {
        title: "A name for the whole Wi-Fi chat",
        description: "Rename the chat everyone shares and every connected device sees the new name.",
        tryIt: "Open the chat menu and choose Rename chat.",
      },
      {
        title: "Install LANDrop on your phone",
        description: "Add LANDrop to your home screen so it opens like an app, full screen.",
        tryIt: "Open LANDrop on your phone and tap Install on the banner, or Settings → Install app.",
      },
      {
        title: "A tidier device list",
        description: "Devices that have been away for a week and have no chat with you are forgotten, so old test phones stop piling up.",
        tryIt: "Open Devices; only the phones and computers you actually use are listed.",
      },
    ],
  },
  {
    version: "0.2.4",
    features: [
      {
        title: "Sweet animal avatars",
        description: "Twenty friendly animals to choose from: a panda, a fox, a deer and more.",
        tryIt: "Settings → Profile → pick one, or tap See all 20.",
      },
      {
        title: "Frame your own photo",
        description: "Pick a photo and choose exactly which part becomes your picture: drag to move it, slide to zoom.",
        tryIt: "Settings → Profile → Use your own photo.",
      },
      {
        title: "A viewer for code, cURL and Markdown",
        description: "Paste code, a cURL command or Markdown and open it full screen, coloured for its language, ready to copy.",
        tryIt: 'Paste curl https://example.com -H "Accept: application/json" into a chat, send it, then tap View cURL.',
      },
      {
        title: "Open up JSON",
        description: "In the JSON viewer, tap a folded “… 3 keys” to unfold that object.",
        tryIt: "Send a .json file and open it.",
      },
      {
        title: "Name your group chat",
        description: "The shared chat is now the Wi-Fi Lounge, and you can call it anything.",
        tryIt: "Open the chat menu and choose Rename chat.",
      },
    ],
  },
];

// A beta (0.2.27-beta.3, AirVite Test) has its release's notes.
function newer(a: string, b: string): boolean {
  const x = a.replace(/-.*/, "").split(".").map(Number);
  const y = b.replace(/-.*/, "").split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return false;
}

/** The notes for this version: its own entry, or the newest one before it when it added nothing people would notice. */
/** A release with only what's new on laptops (and in their browsers): the Android app shows its own. */
export function forLaptop(release: (typeof RELEASES)[number]) {
  return { ...release, features: release.features.filter((f) => f.on !== "android") };
}

export function releaseFor(version: string) {
  const release = RELEASES.find((r) => !newer(r.version, version));
  return release && forLaptop(release);
}

/** Everything added after `previous` up to `current`, newest release first. */
export function releasesSince(previous: string, current: string) {
  return RELEASES.filter((r) => newer(r.version, previous) && !newer(r.version, current))
    .map(forLaptop)
    .filter((r) => r.features.length);
}

// What the lab's cloud promises its members (issue 728). Every line has to
// be true of how the portal runs: when a service starts touching member data
// or a channel changes, update this list and scripts/service-page.test.ts.

export const sections = [
  {
    title: "服務承諾",
    items: [
      "Portal 與 /cloud 由實驗室自己維運，沒有合約保證的可用率。",
      "目標是每月可用率 95% 以上，不含事先公告的維護。",
      "支援時間：平日白天，由實驗室管理員處理；夜間與假日盡力而為。",
      "服務中斷本身不會刪除已上傳的檔案，恢復後照常使用。",
    ],
  },
  {
    title: "中斷公告",
    items: [
      "計畫內的維護，管理員會先在 Portal 公告，並寄信到每位在學成員的實驗室信箱。",
      "Portal 打不開時，公告也看不到，管理員會直接寄信到每位在學成員的實驗室信箱，不經過 Portal。",
    ],
  },
  {
    title: "資安事件",
    items: [
      "管理員發現事件後，先隔離受影響的服務，查明範圍，再修復。",
      "如果成員的資料外洩，實驗室會直接寄信給受影響的成員，說明哪些資料、何時發生、已採取的措施，以及成員該做什麼。",
      "通知會盡快寄出，查明範圍後不拖延。",
      "成員發現可疑情形，請寫信到 winlab@winlab.tw。",
    ],
  },
  {
    title: "資料在哪裡",
    items: [
      "成員資料與 /cloud 的檔案都放在實驗室自己的伺服器。",
      "資料庫與檔案有備份，備份也放在實驗室自己管理的設備。",
      "在實驗室自己的 /cloud 刪除的檔案先進垃圾桶，通常 30 天內可以救回，除非你提早永久刪除；備份依自己的保存期限處理。",
    ],
  },
  {
    title: "哪些第三方會碰到資料",
    items: [
      "Keycloak：實驗室自己架設，負責登入。",
      "Google Workspace：Portal 寄出的信件經它送出；成員自己連結行事曆時，Portal 讀取行事曆活動（見隱私權頁）；成員的信箱與所屬群組會同步到實驗室的 Google 群組。",
      "Gravatar：成員或管理員從 Gravatar 載入頭像時，Portal 把成員信箱的雜湊值傳給它。",
      "瀏覽器的推播服務（Apple、Google、Mozilla、Microsoft）：成員開啟網頁通知時，收到推播訂閱與加密過的通知。",
      "Apple 推播服務（APNs）：iPhone app 的推播代碼與通知。",
      "Google 地圖與 Apple 地圖：成員在聊天室貼出地圖連結時，Portal 把連結、地點名稱與座標送去查詢；瀏覽器也會載入 Google 地圖的嵌入畫面。",
      "YouTube、YouTube Music、Twitch、Bilibili 與 LRCLIB：在音樂 app 搜尋或加入歌曲時，收到搜尋字詞、連結與歌曲資訊。",
      "GitHub 與 GitLab.com：成員匯入 SSH 金鑰時，收到成員輸入的使用者名稱。",
      "成員自己送出的資料：公開分享連結，任何拿到連結的人都能存取；收件匣 webhook 會把成員的收件匣送到成員自己指定的網址。",
      "除了以上服務，以及成員自己設定的連結或 webhook，資料不會離開實驗室。",
    ],
  },
  {
    title: "實驗室與成員各做什麼",
    items: [
      "實驗室：維運服務、備份、修補漏洞、公告中斷、通知外洩。",
      "成員：保管自己的帳號與密碼，不與他人共用。",
      "成員：不要把不屬於實驗室工作的資料放在 /cloud。",
      "成員：分享連結只給需要的人，用完就停止分享。",
      "成員：在共用裝置上用完要登出，發現異常立刻通報。",
    ],
  },
]

export const english = [
  "Availability: the lab runs the portal and /cloud itself, with no contractual guarantee. The target is 95% a month, not counting announced maintenance. Support is on weekdays in the daytime; nights and holidays are best effort. An outage by itself does not delete uploaded files.",
  "Outages: for planned maintenance the admins post an announcement in the portal beforehand and mail every current member's lab address. When the portal is down its announcements are down too, so the admins mail every current member's lab address directly, outside the portal.",
  "Incidents: the admins contain the affected service, find the scope, then fix it. If a member's data is breached, the lab mails each affected member directly: what data, when, what was done, and what the member should do. The mail goes out as soon as the scope is known. To report anything suspicious, write to winlab@winlab.tw.",
  "Data location: member data and /cloud files are on the lab's own servers, and their backups are on equipment the lab manages. A file deleted in the lab's own /cloud is normally recoverable from the trash for 30 days, unless its owner deletes it for good earlier; backups follow their own retention.",
  "Third parties: Keycloak (run by the lab, sign-in); Google Workspace (outgoing mail, the calendar a member chooses to link, and member email addresses and group membership synced to Google Groups); Gravatar (a hash of the member's email, when a member or an admin loads avatars from it); the browsers' push services of Apple, Google, Mozilla and Microsoft (the push subscription and encrypted notifications, when a member turns on web notifications); Apple Push Notification service, APNs (the push token and notifications for the iPhone app); Google Maps and Apple Maps (links, place names and coordinates from map links posted in chat, and Google Maps embeds the browser loads); YouTube, YouTube Music, Twitch, Bilibili and LRCLIB (searches, links and track details from the music app); GitHub and GitLab.com (the username a member types to import SSH keys). Members can also send data out themselves: a public file link reaches anyone who has it, and an inbox webhook posts the member's inbox to a URL they choose. Apart from these services, and links or webhooks a member sets up, data does not leave the lab.",
  "Duties: the lab runs the service, backs it up, patches it, announces outages and notifies breaches. Members keep their own account and password to themselves, keep non-lab data out of /cloud, share links only with those who need them and stop sharing when done, sign out of shared devices and report anything odd at once.",
]

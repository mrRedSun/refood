// What changed in refood, newest first, as the people who use it would notice it. A pull request with
// such a change adds its entry at the top (AGENTS.md). The list ships with the app, so it never
// names something that is not there yet. An entry keeps its id for good: Members' marks point at it.
import { ReleaseNoteId, type Locale } from "@refood/domain"

export type NoteKind = "new" | "better" | "fixed"

export interface ReleaseNote {
  readonly id: ReleaseNoteId
  /** The day it went live, as `YYYY-MM-DD`. */
  readonly date: string
  readonly kind: NoteKind
  /** One short sentence in each language. */
  readonly text: Readonly<Record<Locale, string>>
}

const note = (date: string, kind: NoteKind, id: string, en: string, uk: string): ReleaseNote => ({
  id: ReleaseNoteId.make(id),
  date,
  kind,
  text: { en, uk }
})

export const releaseNotes: readonly ReleaseNote[] = [
  note(
    "2027-01-02",
    "fixed",
    "plan-spacing",
    "On a computer, the cards above your week no longer touch each other, and the row of days lines up with them.",
    "На комп’ютері картки над тижнем більше не злипаються, а рядок днів стоїть рівно під ними."
  ),
  note(
    "2027-01-02",
    "better",
    "timer-tile",
    "Timers have large digits and a border that empties; you can set one back, clear them all, or go on without one.",
    "У таймерів великі цифри й рамка, що порожніє. Їх можна скинути, прибрати всі разом або піти далі без таймера."
  ),
  note(
    "2027-01-02",
    "better",
    "meal-prep-step-amounts",
    "Each food in a meal prep step now shows its total and dish shares in line, and says how much to take from an earlier step.",
    "У кроках готування наперед видно загальну кількість і частки страв, а також скільки взяти з попереднього кроку."
  ),
  note(
    "2027-01-02",
    "new",
    "midnight-pink-backgrounds",
    "Midnight Pink has three more backgrounds to pick from: Aurora, Lights and Sunset. Find them under Theme in Profile.",
    "Темно-рожева тема має ще три тла на вибір: Сяйво, Вогники й Захід сонця. Їх можна знайти під темою в профілі."
  ),
  note(
    "2027-01-02",
    "fixed",
    "clearer-controls",
    "Picked filters, choices, switches and fields are easier to see in every theme.",
    "Вибрані фільтри, варіанти, перемикачі й поля тепер краще видно в кожній темі."
  ),
  note(
    "2027-01-02",
    "better",
    "cooking-ahead",
    "Two meal preps on one day are easy to tell apart: each shows its own name and part, and every meal says which one makes it.",
    "Два готування наперед в один день легко розрізнити: кожне показує свою назву й частину, а кожна страва каже, яке з них її готує."
  ),
  note(
    "2027-01-02",
    "better",
    "borshch-logo",
    "refood has its own logo, a bowl of borshch. An installed app can take a few days to show it.",
    "refood має власний логотип, тарілку борщу. Встановлений застосунок може показати його лише за кілька днів."
  ),
  note(
    "2027-01-02",
    "fixed",
    "air-fryer-steps",
    "Steps cooked in an air fryer now say air fryer and its temperature, not oven.",
    "Кроки в аерогрилі тепер показують аерогриль і його температуру, а не духовку."
  ),
  note(
    "2027-01-02",
    "new",
    "timer-notifications",
    "Close the app while dinner cooks: your phone or computer can tell you when a timer ends. Turn it on in Profile.",
    "Закривайте застосунок, поки страва готується: телефон чи комп’ютер повідомить, коли вийде час. Увімкніть це в профілі."
  ),
  note(
    "2027-01-02",
    "new",
    "chef-week-one-tap",
    "Ask the chef for a week of meals, leave out what you don't want, and fill your plan with one tap.",
    "Попросіть шефа скласти тиждень, приберіть зайве й заповніть план одним дотиком."
  ),
  note(
    "2027-01-02",
    "new",
    "answer-notifications",
    "Leave the chat while the chef thinks: your phone or computer can tell you when the answer is ready. Turn it on in Profile.",
    "Можна вийти з чату, поки шеф думає: телефон чи комп’ютер повідомить, коли відповідь буде готова. Увімкніть це в профілі."
  ),
  note(
    "2027-01-02",
    "fixed",
    "photo-labels-and-desktop-cooking",
    "Labels and buttons on a dish's photo in the plan stay readable on light photos, and cooking on a computer shows your theme's picture.",
    "Підписи й кнопки на фото страви в плані добре видно й на світлих фото, а готування на комп’ютері показує картинку вашої теми."
  ),
  note(
    "2027-01-02",
    "fixed",
    "answers-run-on",
    "The chef finishes an answer even when you leave the app or lose the connection, and it is there when you come back.",
    "Шеф завершує відповідь, навіть якщо ви вийшли із застосунку чи зник зв’язок, і вона чекатиме на вас, коли повернетеся."
  ),
  note(
    "2027-01-02",
    "new",
    "liquid-glass",
    "A new look: glass panels over a picture that each theme has its own, and an Auto theme that turns light or dark with your phone.",
    "Новий вигляд: скляні панелі над картинкою, своєю в кожній темі, і тема «Авто», що стає світлою чи темною разом із телефоном."
  ),
  note(
    "2027-01-02",
    "new",
    "leave-household",
    "In Profile you can now leave your household, or remove someone from it, and they lose access everywhere at once.",
    "У профілі тепер можна вийти з домогосподарства або вилучити когось із нього, і доступ зникне всюди одразу."
  ),
  note(
    "2027-01-02",
    "new",
    "meal-prep-screens",
    "Cook ahead for the week: plan a meal prep with the chef, follow it step by step on any device, and the plan knows what is ready.",
    "Готуйте на тиждень наперед: сплануйте все із шефом, ідіть крок за кроком на будь-якому пристрої, а план знатиме, що вже готове."
  ),
  note(
    "2027-01-02",
    "fixed",
    "ticks-after-a-change",
    "Quick ticks on the shopping list are kept when someone else in your household has just changed it.",
    "Швидкі позначки у списку покупок зберігаються, навіть якщо хтось із домогосподарства щойно його змінив."
  ),
  note(
    "2027-01-02",
    "fixed",
    "silpo-total-unpriced",
    "The Silpo total on the shopping list now says how many products have no price, instead of quietly counting them as free.",
    "Сума Сільпо в списку покупок тепер каже, скільки товарів без ціни, а не тихо рахує їх безплатними."
  ),
  note(
    "2027-01-02",
    "new",
    "chef-meal-prep",
    "The chef plans cooking ahead for your week: what to make in one go, what to freeze, and what to do with the food when plans change.",
    "Шеф планує готування наперед на тиждень: що зробити за один раз, що заморозити і куди подіти їжу, коли плани змінилися."
  ),
  note(
    "2027-01-02",
    "new",
    "meal-states-screens",
    "The plan shows which meals only need reheating or finishing, and the Pantry keeps what you cooked, with how long it is good.",
    "План показує, які страви лишилося тільки розігріти чи доготувати, а комора пам’ятає приготоване і до коли його вжити."
  ),
  note(
    "2027-01-02",
    "new",
    "cooking-live-pill",
    "Cooking goes on while you use the rest of the app: a small floating card shows your step and timer, and takes you back with one tap.",
    "Готування триває, коли ви в інших розділах: маленька картка показує крок і таймер і одним дотиком повертає назад."
  ),
  note(
    "2027-01-02",
    "new",
    "open-offline",
    "refood opens without a signal: read your list, week and opened Recipes, and ticks are saved once you're back online.",
    "refood відкривається й без зв’язку: список, тиждень і відкриті рецепти під рукою, а позначки збережуться, щойно буде інтернет."
  ),
  note(
    "2027-01-02",
    "new",
    "correct-food-figures",
    "When a food's calories look wrong, open the ingredient in a recipe and correct them. Your fix counts for your whole household.",
    "Якщо калорії продукту здаються хибними, відкрийте інгредієнт у рецепті й виправте їх. Це діятиме для всього домогосподарства."
  ),
  note(
    "2027-01-02",
    "better",
    "chef-technique",
    "The chef's recipes follow better kitchen technique, and where a step may puzzle you, a short line under it says why.",
    "Рецепти шефа тепер краще враховують кухонну техніку, а там, де крок може здивувати, короткий рядок під ним пояснює чому."
  ),
  note(
    "2027-01-02",
    "better",
    "kitchen-notes-page",
    "Kitchen notes now have a page of their own, opened from Profile, so a long list no longer crowds the rest of your settings.",
    "Кухонні нотатки тепер на окремій сторінці, що відкривається з профілю, тож довгий список більше не займає всі налаштування."
  ),
  note(
    "2027-01-02",
    "better",
    "chef-one-voice",
    "The chef's Ukrainian is cleaner: one way of addressing you, fewer odd words and no weekday that does not match its date.",
    "Шеф пише кращою українською: завжди звертається до вас однаково, рідше помиляється в словах і не плутає днів тижня."
  ),
  note(
    "2027-01-02",
    "new",
    "pantry-from-photo",
    "Send the chef a photo of your fridge, shopping or receipt, check what would change in the Pantry, and apply it with one tap.",
    "Надішліть шефу фото холодильника, покупок чи чека: перевірте, що зміниться в коморі, і застосуйте одним дотиком."
  ),
  note(
    "2027-01-02",
    "new",
    "chef-model",
    "If you run the server, pick the chef's Claude model and how hard it thinks, under Chef in Profile.",
    "Якщо сервер ваш, виберіть у профілі в розділі «Шеф» модель Claude і наскільки ретельно вона думає."
  ),
  note(
    "2027-01-02",
    "new",
    "meals-cooked-ahead",
    "Tell the chef what you've already cooked, prepped or frozen, and the shopping list stops asking for what you no longer need.",
    "Розкажіть шефу, що ви вже приготували, підготували чи заморозили, і список покупок не проситиме зайвого."
  ),
  note(
    "2027-01-02",
    "new",
    "replaced-suggestions",
    "When the chef changes a dish you asked about, the old version folds into one line, so it's clear which suggestions count.",
    "Коли шеф змінює страву на ваше прохання, стара версія згортається в один рядок, і видно, які пропозиції актуальні."
  ),
  note(
    "2027-01-02",
    "new",
    "dishes-for-some",
    "A planned dish can be for one or a few of you: tap For whom on it, and see each person's own week and calories.",
    "Страву в плані можна призначити комусь одному чи кільком: торкніться «Для кого» й дивіться тиждень і калорії кожного."
  ),
  note(
    "2027-01-02",
    "new",
    "kitchen-notes-edit",
    "You can now add and edit kitchen notes in Profile yourself, and each one shows who added it and when.",
    "Тепер кухонні нотатки можна додавати й змінювати в профілі, і біля кожної видно, хто й коли її додав."
  ),
  note(
    "2027-01-02",
    "fixed",
    "frying-oil-calories",
    "Calories no longer count all the oil a dish is fried in, only what the food takes up, and the figure is marked as approximate.",
    "Калорії більше не враховують усю олію, у якій смажать, а лише ту, що вбирає їжа, і таке число позначено як приблизне."
  ),
  note(
    "2027-01-01",
    "better",
    "cart-change-details",
    "Before a Silpo cart change, open it to see each product with its photo, price, amount and an estimated total.",
    "Перш ніж підтвердити зміну кошика Сільпо, відкрийте її: там видно фото, ціну й кількість кожного товару та орієнтовну суму."
  ),
  note(
    "2027-01-01",
    "better",
    "golos-text",
    "refood has a new font, Golos Text, across every screen.",
    "У refood новий шрифт на всіх екранах: Golos Text."
  ),
  note(
    "2027-01-01",
    "better",
    "plan-around-today",
    "The plan now starts with today, with big photos. The “…” button on a dish swaps, moves or takes it off in a tap or two.",
    "План тепер починається з сьогодні, з великими фото. Кнопкою «…» страву можна замінити, перенести чи прибрати за один-два дотики."
  ),
  note(
    "2027-01-01",
    "better",
    "chef-saves-own-recipes",
    "The chef now saves the notes and recipes you ask for by itself, and asks you to tap a button only after reading an imported recipe.",
    "Шеф тепер сам зберігає нотатки й рецепти, про які ви просите, і просить натиснути кнопку лише після того, як прочитав імпортований рецепт."
  ),
  note(
    "2027-01-01",
    "better",
    "photo-when-opened",
    "A Recipe without a photo now gets one when you open it, unless you removed its photo yourself.",
    "Рецепт без фото тепер отримує його, коли ви його відкриваєте, якщо тільки ви не прибрали фото самі."
  ),
  note(
    "2027-01-01",
    "better",
    "undo-after-reload",
    "Undo now stays on earlier chef replies after a reload or on another device, and says when a later change prevents it.",
    "«Скасувати» тепер лишається на давніших відповідях шефа після перезавантаження чи на іншому пристрої й показує, коли скасувати вже не можна."
  ),
  note(
    "2027-01-01",
    "fixed",
    "proposed-cart-names",
    "A proposed Silpo cart change now names every product, so you can apply it, and Silpo lookups are no longer listed as changes.",
    "Запропонована шефом зміна кошика називає кожен товар, тож її можна застосувати, а пошук у Сільпо більше не позначено як зміну."
  ),
  note(
    "2027-01-01",
    "new",
    "kitchen-notes-in-profile",
    "Profile now lists the kitchen notes the chef keeps, and you can delete any of them.",
    "У профілі тепер видно кухонні нотатки, які зберігає шеф, і будь-яку можна видалити."
  ),
  note(
    "2027-01-01",
    "better",
    "nutrition-per-person",
    "Calories and macros are now always for one person: a serving of a recipe, your day in the plan, an average day of the week.",
    "Калорії, білки, жири й вуглеводи тепер завжди на одну людину: порція рецепта, ваш день у плані, середній день тижня."
  ),
  note(
    "2027-01-01",
    "better",
    "confirm-card-plain",
    "The card that waits for your tap now says plainly that nothing has changed yet, and names each Silpo product above a short button.",
    "Картка, що чекає на ваше підтвердження, тепер прямо каже, що нічого ще не змінено, і називає кожен товар Сільпо над короткою кнопкою."
  ),
  note(
    "2027-01-01",
    "better",
    "unverified-amounts-marked",
    "Unconfirmed amounts read from a video or photo now carry a small warning mark in the steps, in Cooking Mode and beside the chat.",
    "Непідтверджені кількості з відео чи фото тепер мають маленьку позначку в кроках, у режимі готування й поруч із чатом."
  ),
  note(
    "2027-01-01",
    "better",
    "plan-dishes-open-recipes",
    "Tap a dish in the plan to open its recipe, at the servings you planned. Every dish shows its photo, and the “…” button changes the meal.",
    "Страва в плані тепер із фото й відкриває рецепт на заплановані порції, а кнопка «…» змінює прийом їжі."
  ),
  note(
    "2027-01-01",
    "fixed",
    "new-line-keeps-place",
    "Starting a new line no longer jumps the chat to the end, and typing in the Pantry field no longer moves the list.",
    "Новий рядок більше не перекидає чат у кінець, а друк у полі комори не зсуває список."
  ),
  note(
    "2027-01-01",
    "fixed",
    "typing-keeps-place",
    "Typing a message no longer drags the page down: you stay where you were reading.",
    "Сторінка більше не сповзає вниз, поки ви друкуєте: ви лишаєтеся там, де читали."
  ),
  note(
    "2027-01-01",
    "fixed",
    "touch-enter-new-line",
    "On a phone or tablet, Enter in the chat field now starts a new line, and the send button sends the message.",
    "На телефоні чи планшеті Enter у полі чату тепер починає новий рядок, а повідомлення надсилає кнопка."
  ),
  note(
    "2027-01-01",
    "better",
    "food-estimates",
    "Foods missing from the reference table now get the chef's estimate after a while, marked ≈.",
    "Продукти, яких немає в довідковій таблиці, згодом отримують приблизну оцінку від шефа з позначкою ≈."
  ),
  note(
    "2027-01-01",
    "better",
    "cart-against-plan",
    "The chef fills the Silpo cart faster, checks it against your meals and Pantry, and its confirm button survives a reload.",
    "Шеф швидше наповнює кошик Сільпо, звіряє його з меню й коморою, а кнопка підтвердження не зникає після перезавантаження."
  ),
  note(
    "2027-01-01",
    "fixed",
    "android-nav-bar",
    "In dark mode, the installed Android app's bottom bar should no longer stay white; reinstall refood or give it a few days.",
    "У темному режимі нижня панель застосунку на Android не має лишатися білою: зачекайте кілька днів або встановіть refood наново."
  ),
  note(
    "2027-01-01",
    "new",
    "chat-photos",
    "Add photos to a message to the chef: of the fridge, a dish or a written recipe.",
    "До повідомлення шефу можна додати фото: холодильника, страви чи записаного рецепта."
  ),
  note(
    "2027-01-01",
    "new",
    "whats-new",
    "A What's new page in your profile, and a short note after an update, which you can switch off.",
    "У профілі з’явилася сторінка «Що нового», а після оновлення refood коротко розповість про зміни, якщо захочете."
  ),
  note(
    "2027-01-01",
    "new",
    "calories",
    "Recipes show calories per serving, marked when the figure is rough or something is missing from it.",
    "У рецептах видно калорії на порцію, із позначкою, коли цифра приблизна або чогось у ній бракує."
  ),
  note(
    "2027-01-01",
    "new",
    "pantry-tab",
    "The Pantry: what you have at home, where it is kept and how much is left.",
    "Комора: що є вдома, де воно лежить і скільки лишилося."
  ),
  note(
    "2027-01-01",
    "new",
    "pantry-by-words",
    "Tell the chef or the Telegram bot what you bought or ran out of, and the Pantry updates itself.",
    "Напишіть шефу чи боту в Telegram, що купили або що закінчилося, і комора оновиться сама."
  ),
  note(
    "2027-01-01",
    "new",
    "pantry-shopping",
    "The shopping list leaves out what is already at home, and cooking can take the used food out of the Pantry.",
    "Список покупок пропускає те, що вже є вдома, а після готування використане можна прибрати з комори."
  ),
  note(
    "2027-01-01",
    "new",
    "install-android",
    "On Android, refood can be put on your home screen and opened full screen.",
    "На Android refood можна додати на головний екран і відкривати на весь екран."
  ),
  note(
    "2027-01-01",
    "new",
    "midnight-pink",
    "A dark pink theme, Midnight Pink, has joined the others.",
    "З’явилася темно-рожева тема."
  ),
  note(
    "2027-01-01",
    "better",
    "chat-unsent",
    "A message you have not sent yet stays in its chat, even after a reload.",
    "Ненадіслане повідомлення чекає у своєму чаті навіть після перезавантаження сторінки."
  ),
  note(
    "2027-01-01",
    "better",
    "chat-newest",
    "A chat opens at its newest message, and a button brings you back down from anywhere.",
    "Чат відкривається на останньому повідомленні, а кнопка повертає вниз із будь-якого місця."
  ),
  note(
    "2027-01-01",
    "better",
    "clear-errors",
    "When something fails, refood says what exactly, and whether the trouble is on its side or elsewhere.",
    "Коли щось не виходить, refood пояснює, що саме сталося і чи проблема в ньому самому."
  ),
  note(
    "2027-01-01",
    "better",
    "dish-photos",
    "Dishes get a fitting photo much more often.",
    "Для страв набагато частіше знаходиться вдале фото."
  ),
  note(
    "2027-01-01",
    "fixed",
    "pantry-forms",
    "The Pantry knows different forms of a food's name, and no longer writes one food down twice.",
    "Комора впізнає різні форми назви продукту й більше не записує те саме двічі."
  ),
  note(
    "2027-01-01",
    "fixed",
    "cart-buttons",
    "Every change to the Silpo cart that the chef suggests now comes with its button.",
    "Кожна зміна кошика Сільпо, яку пропонує шеф, тепер має свою кнопку."
  ),
  note(
    "2027-01-01",
    "fixed",
    "silpo-week-cart",
    "The chef can fill a whole week's Silpo cart in one go instead of giving up halfway.",
    "Шеф збирає кошик Сільпо на цілий тиждень за один раз і більше не кидає справу на півдорозі."
  ),
  note(
    "2027-01-01",
    "fixed",
    "silpo-connect",
    "Silpo connects and answers again.",
    "Сільпо знову під’єднується й відповідає."
  ),
  note(
    "2026-12-31",
    "new",
    "chef",
    "Ask the chef what to cook: it suggests whole recipes with photos and saves the ones you like.",
    "Запитайте шефа, що приготувати: він запропонує повні рецепти з фото й збереже ті, що сподобаються."
  ),
  note(
    "2026-12-31",
    "new",
    "undo",
    "Everything the chef changes in one reply can be undone with one tap.",
    "Усе, що шеф змінив однією відповіддю, скасовується одним дотиком."
  ),
  note(
    "2026-12-31",
    "new",
    "recipes",
    "A shared recipe book that keeps every earlier version, so nothing is lost by editing.",
    "Спільна книга рецептів, яка пам’ятає всі попередні версії, тож редагувати не страшно."
  ),
  note(
    "2026-12-31",
    "new",
    "import",
    "Add a recipe from a web page, a YouTube or Instagram video, a photo or pasted text.",
    "Рецепт можна додати з сайту, відео з YouTube чи Instagram, фото або вставленого тексту."
  ),
  note(
    "2026-12-31",
    "new",
    "cooking-mode",
    "Step-by-step cooking with timers, which picks up where you were after a reload.",
    "Покрокове готування з таймерами, яке після перезавантаження продовжує з того самого місця."
  ),
  note(
    "2026-12-31",
    "new",
    "plan-list",
    "Plan the week's meals and get a shopping list from the plan.",
    "Сплануйте страви на тиждень і отримайте з плану список покупок."
  ),
  note(
    "2026-12-31",
    "new",
    "silpo-cart",
    "Send the shopping list to your Silpo cart. Ordering and paying stay with you.",
    "Список покупок можна перенести в кошик Сільпо. Замовляєте й платите тільки ви самі."
  ),
  note(
    "2026-12-31",
    "new",
    "household",
    "Invite the people you cook with, and share recipes, the plan and the shopping list.",
    "Запросіть тих, з ким готуєте: рецепти, план і список покупок будуть спільні."
  ),
  note("2026-12-31", "new", "telegram", "The same chef answers in Telegram.", "Той самий шеф відповідає і в Telegram."),
  note(
    "2026-12-31",
    "new",
    "assistants",
    "Claude, ChatGPT and other assistants can be connected to your recipes and plan.",
    "Claude, ChatGPT та інших помічників можна під’єднати до своїх рецептів і плану."
  ),
  note(
    "2026-12-31",
    "new",
    "languages",
    "The app speaks English and Ukrainian, and a recipe can be read in either.",
    "Застосунок говорить українською та англійською, і рецепт можна читати будь-якою з них."
  ),
  note(
    "2026-12-31",
    "new",
    "desktop",
    "On a computer every screen has a layout of its own.",
    "На комп’ютері кожен екран розкладено під велику ширину."
  ),
  note(
    "2026-12-31",
    "new",
    "profile-picture",
    "You can set a picture of yourself.",
    "Можна поставити своє фото профілю."
  ),
  note(
    "2026-12-31",
    "better",
    "step-amounts",
    "Each cooking step says how much of every ingredient it needs.",
    "У кожному кроці видно, скільки якого інгредієнта потрібно."
  ),
  note(
    "2026-12-31",
    "fixed",
    "chef-steady",
    "The chef no longer freezes or repeats itself, and after Stop it answers only your new message.",
    "Шеф більше не зависає й не повторюється, а після «Зупинити» відповідає лише на нове повідомлення."
  ),
  note(
    "2026-12-31",
    "fixed",
    "silpo-matching",
    "Silpo suggestions are the right products in the right amount, without a second brand or an extra pack.",
    "Шеф підбирає в Сільпо саме ті продукти й у тій кількості, що треба, без зайвих брендів і пачок."
  )
]

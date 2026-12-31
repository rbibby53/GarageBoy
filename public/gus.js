'use strict';
// Everything Gus says. Lines are picked by a seed (usually today's date plus what he is
// talking about), so he does not change his wording every time the screen redraws, but
// he does say it differently tomorrow.
window.GusLines = (() => {
  const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const pick = (pool, seed) => pool[hash(String(seed)) % pool.length];
  const fmt = (line, vars) => line.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m));
  /** One line from a pool with the blanks filled in. */
  const line = (pool, seed, vars = {}) => fmt(pick(pool, seed), vars);

  // What the mechanic calls the thing in front of them.
  const RIDES = { sportbike: 'bike', scooter: 'scooter', trailer: 'trailer', snowmobile: 'sled', convertible: 'convertible', truck: 'truck', moto: 'bike', rv: 'rig', jeep: 'rig', van: 'van', wagon: 'wagon', coupe: 'car', pontoon: 'pontoon', sail: 'sailboat', jetski: 'ski', atv: 'quad', utv: 'side-by-side', dirtbike: 'bike' };
  const ride = (v) => RIDES[v.style] || { boat: 'boat', offroad: 'machine' }[v.type] || 'car';

  const TITLES = ['ROOKIE', 'GREASE MONKEY', 'WRENCH TURNER', 'DRIVEWAY PRO', 'GARAGE ACE', 'MASTER TECH', 'SHOP FOREMAN', 'PIT BOSS', 'GEARHEAD SAGE', 'LEGEND'];
  const LEVEL_UP = [
    '', 'GREASE MONKEY! You have officially gotten your hands dirty.',
    'WRENCH TURNER! I hung a screwdriver on the pegboard for you.',
    'DRIVEWAY PRO! The neighbors are going to start asking you questions.',
    'GARAGE ACE! Most people never keep records this good.',
    'MASTER TECH! I had a sign made. Look up.',
    'SHOP FOREMAN! You could run this place. I put in a lift.',
    'PIT BOSS! I am taking notes from you now. Hung a banner for it.',
    'GEARHEAD SAGE! People will travel to hear you talk about torque specs. I painted the bay lines.',
    'LEGEND! There is nothing left I can teach you. I will keep talking anyway. The gold star is yours.',
  ];

  const TAGLINES = ['CAR MAINTENANCE QUEST', 'OIL IS CHEAPER THAN ENGINES', 'A PAPER TRAIL ADVENTURE', 'NOW WITH 100% MORE GUS', 'CHECK ENGINE LIGHT: THE GAME', 'RIGHTY TIGHTY, LEFTY LOOSEY'];

  // ---- hello ----
  const HELLO = {
    morning: ['Morning!', 'Morning. Coffee is on.', 'Early start. I like it.', 'Rise and shine.'],
    afternoon: ['Afternoon!', 'Hey there.', 'Good to see you.', 'Welcome back.'],
    evening: ['Evening!', 'Evening. Long day?', 'Hey. Still at it, I see.'],
    night: ['Burning the midnight oil?', 'Late one. I was just closing up.', 'Could not sleep either, huh?'],
  };
  const HELLO_EVENT = {
    xmas: ['Merry Christmas from the shop!', 'Ho ho hold on, let me find my clipboard.', 'Like the hat? The lights took me all afternoon.'],
    halloween: ['Boo! Nothing scarier than a skipped oil change.', 'Happy Halloween. The pumpkin is not a warning light.', 'Spooky season. I checked: no ghosts in the machine.'],
    july4: ['Happy Fourth!', 'Happy Independence Day. Keep the fireworks away from the gas cans.'],
    stpat: ['Top of the morning! Lucky for you, maintenance is not about luck.'],
    newyear: ['Happy New Year! Resolution: write everything down. You are already doing it.', 'Happy New Year! Same {ride}, fresh calendar.', 'New year. The odometer does not reset, but the excuses do.'],
    valentine: ['Happy Valentine\'s Day. Nothing says love like a full service history.', 'Roses are red, coolant is green. Or orange. Check your manual.'],
    easter: ['Happy Easter! I hid three eggs around the shop. Do not look in the oil pan.', 'Happy Easter. Yes, they are ears. No, we are not discussing it.'],
    thanksgiving: ['Happy Thanksgiving! Thankful for customers who keep their receipts.', 'Happy Thanksgiving. The turkey wandered in. I am not asking questions.', 'Big travel weekend. Check the tire pressure before you load up the family.'],
  };
  const HELLO_SEASON = {
    winter: ['Cold out there.', 'Brr. Batteries hate this weather.'],
    spring: ['Spring is here. Pollen on everything.', 'Nice day for an open garage door.'],
    summer: ['Hot one today.', 'Summer. Road trip weather.'],
    fall: ['Leaves are turning.', 'Good wrenching weather, fall.'],
  };
  const HELLO_TYPE = {
    boat: ['Ahoy!', 'Permission to come aboard?', 'Water looks good today.', 'Welcome to the dock.'],
    offroad: ['Trail is calling.', 'Smells like two-stroke and pine out here.', 'Welcome to the trailhead.'],
  };
  const AWAY = ['It has been {days} days. I was starting to think you sold it.', 'Look who it is! {days} days. I kept the lights on.', '{days} days since I saw you. The {ride} missed you. So did I, a little.'];
  const STATUS = {
    clean: ['{name} is all caught up. Nothing due.', 'Nothing on my list for {name}. Enjoy it.', '{name} is squared away. Go drive it.', 'Clean sheet on {name}. That does not happen by accident.'],
    over: ['{name} has {over} overdue.', '{over} overdue on {name}. Let us deal with it.', 'I have {over} past due on {name}.'],
    soon: ['{name} has {soon} coming up.', 'Nothing late on {name}, but {soon} coming due.'],
    both: ['{name}: {over} overdue and {soon} coming up.', 'On {name} I have {over} overdue, {soon} right behind.'],
  };
  const WELCOME = ['Name\'s Gus. I keep track of your car so you don\'t have to. What are we working on?', 'I\'m Gus. I remember the oil changes so you can forget them. What are we working on?'];

  // ---- the nagging ----
  const ODO_FIRST = ['I don\'t have {what} for {name} yet. What does the {meter} say?', 'First things first: what is the {meter} on {name} showing?'];
  const ODO_STALE = [
    'It\'s been {days} days since you gave me a reading on {name}.{guess} What\'s the {meter} at now?',
    '{days} days, no reading on {name}.{guess} Read me the {meter}?',
    'I am flying blind on {name}. Last reading was {days} days ago.{guess} What does the {meter} say?',
    'Quick one: {name}\'s {meter}? It has been {days} days.{guess}',
  ];
  const OVER_MILD = ['{item} is overdue ({due}). Did you get it done?', '{item} just slipped past due ({due}). Already handled?', 'Time for {item} ({due}). Did that happen yet?'];
  const OVER_BAD = ['{item} is well overdue ({due}). Did you get it done?', 'We need to talk about {item}. It is {due}. Tell me it\'s done.', '{item}: {due}. Did you do it and forget to tell me?'];
  const OVER_SEVERE = ['{item} is way past due ({due}). Please tell me that got done.', 'I am not mad about {item}. I am just {due} worth of disappointed. Is it done?', '{item}, {due}. I have been staring at this one. Done yet?'];
  const SOON = [
    'Heads up: {item} is coming due ({due} left). Might be time to book it.',
    '{item} is on deck ({due} left). No rush, but do not forget.',
    'Putting {item} on your radar: {due} to go.',
    'About {due} until {item}. Easier to plan it than to be surprised.',
  ];
  const UNKNOWN = [
    'I\'ve got no record of {item}. Know when it was last done? If not, I\'ll just start counting from today.',
    '{item}: nothing in my books. Log it if you know, or I will start the clock today.',
    'When was {item} last done? No clue is a fine answer. I will count from today.',
  ];
  const DATE_SOON = ['{item} is due {date}, {when}. Don\'t let it sneak up on you.', '{item}: {date}, {when}. Paperwork waits for nobody.', 'On the calendar: {item}, {date} ({when}).'];
  const DATE_LATE = ['{item} was due {date}. Did that get handled?', '{item} passed on {date}. Tell me that is taken care of.'];
  const CODE = ['The dongle pulled {code} off {name}.{text} Worth a look before it gets expensive.', '{name} is trying to tell us something: {code}.{text}'];
  const BATTERY = ['{name}\'s battery is resting at {volts} volts. That is on the weak side. Test it before it strands you.', 'Only {volts} volts with the engine off. {name} may want a battery soon.'];
  const STRAY = ['A dongle checked in from a car I don\'t know. VIN ends in {vin}. Whose is it?', 'I have reports for a VIN ending in {vin}, and no car to file them under.'];
  const RECALL_OPEN = ['NHTSA has {n} on file for the {model}. Recall work is free at a dealer.', '{n} on the {model}, per NHTSA. The dealer fixes those for nothing.'];
  const RECALL_ASK = ['Want me to check NHTSA for safety recalls on your {model}? Only the year, make and model get sent.', 'I can look up recalls on the {model} with NHTSA. It only sends year, make and model. Want me to?'];

  // What kind of job a schedule item is, by its name. Used for a second sentence here and there.
  const KINDS = [
    ['oil', /\boil\b/i], ['tires', /tire|rotation|alignment/i], ['brakes', /brake/i], ['battery', /battery/i], ['wipers', /wiper/i],
    ['coolant', /coolant|antifreeze/i], ['air', /air filter/i], ['cabin', /cabin/i], ['trans', /transmission|gear ?case|gear oil|gear lube|differential/i],
    ['plugs', /spark/i], ['belt', /belt|chain/i], ['impeller', /impeller/i], ['anode', /anode|zinc/i], ['winter', /winteriz/i], ['bearings', /bearing/i], ['grease', /grease|lube/i], ['fuel', /fuel/i],
  ];
  const kindOf = (name) => (KINDS.find(([, re]) => re.test(name)) || [null])[0];
  const NUDGE = { // why it matters, tacked on to a reminder now and then
    oil: ['Old oil is just expensive sludge.', 'Oil is the cheapest part of the engine.'],
    tires: ['Rotating them is how four tires wear out together instead of two at a time.'],
    brakes: ['Brakes are the one system I will not joke about.', 'Going is optional. Stopping is not.'],
    battery: ['Batteries never die on a nice day.'],
    wipers: ['You find out wipers are bad at exactly the wrong moment.'],
    coolant: ['Coolant wears out quietly, then the gauge does not.'],
    air: ['Engines breathe too.'],
    cabin: ['That filter is the one you are breathing through.'],
    trans: ['Gear oil does not ask for much. Just this.'],
    plugs: ['Tired plugs cost you at every fill-up.'],
    belt: ['Belts give a little warning and then none at all.'],
    impeller: ['An impeller is a ten dollar part protecting a whole engine.'],
    anode: ['Anodes are meant to be eaten. Better them than the lower unit.'],
    winter: ['Water left in the block over a freeze is how engines crack.'],
    bearings: ['A dry bearing lets go on the highway, not in the driveway.'],
    grease: ['Grease is cheap. Bushings are not.'],
    fuel: ['Clean fuel in, fewer headaches out.'],
  };
  const PRAISE_KIND = {
    oil: ['Fresh oil. The engine thanks you.', 'Nothing like clean oil on the dipstick.'],
    tires: ['Good. Even wear, longer life.', 'Tires are the only part touching the road. Money well spent.'],
    brakes: ['Brakes done. I will sleep better.', 'Fresh brakes. Take it easy for the first few stops while they bed in.'],
    battery: ['New battery. No more holding your breath on cold mornings.'],
    wipers: ['New wipers. Now you get to enjoy the rain.'],
    coolant: ['Coolant sorted. That one gets forgotten a lot.'],
    air: ['It can breathe again.'],
    cabin: ['And so can you.'],
    trans: ['Gear oil done. That is the one people skip.'],
    plugs: ['New plugs. It should start a little happier.'],
    belt: ['Good call. Those are never fun to do on the side of the road.'],
    impeller: ['New impeller. Watch for that tell-tale stream first time out.'],
    anode: ['Fresh anodes. The lower unit says thanks.'],
    winter: ['Winterized. Sleep tight, boat.'],
    bearings: ['Bearings packed. Tow with confidence.'],
    grease: ['Greased up and quiet.'],
  };
  const PRAISE = ['Nice work! That\'s in the books.', 'Logged. Future you just sent a thank-you note.', 'Done and written down. That is the whole game.', 'Beautiful. Another one for the paper trail.', 'That is how it is done.', 'On the record. Good job.'];
  const PRAISE_FIRST = ['First record on {name}! Every good service history starts with one line.', 'And we are off. First entry for {name} is in the books.'];
  const PRAISE_DIY = ['Did it yourself, too. Respect.', 'DIY! Knuckles intact, I hope.', 'You did the work yourself. That is extra credit in my book.'];
  const PRAISE_PRICEY = ['{cost}. That one stings, but it is done.', '{cost}... oof. Cheaper than what happens if you skip it.', '{cost}. Keep that receipt somewhere safe.'];
  const PRAISE_BIG = ['{n} items in one visit! Efficient.', 'Knocked out {n} at once. I like your style.'];
  const PRAISE_CLEAN = ['And that clears the list. {name} is fully caught up!', 'That was the last one. Clean sheet on {name}!'];

  // ---- meter and fuel reactions ----
  const digits = (n) => String(Math.floor(n));
  const isRep = (n) => /^(\d)\1{3,}$/.test(digits(n));
  const isPal = (n) => { const d = digits(n); return d.length >= 5 && d === [...d].reverse().join(''); };
  /** Something worth saying about the meter going from `before` to `after`, or null. */
  function milestone(before, after, v, u, mi) {
    if (!before || after <= before) return null;
    const crossed = (step) => Math.floor(after / step) > Math.floor(before / step) ? Math.floor(after / step) * step : 0;
    const big = v.unit === 'hr' ? 1000 : 100000, mid = v.unit === 'hr' ? 500 : 50000, small = v.unit === 'hr' ? 100 : 10000;
    let hit;
    if ((hit = crossed(big))) return line(['{n} {unit}! {name} just joined the club. Take a picture of the {meter}.', '{n} {unit}. Not many make it this far with records to prove it. Well done.'], after, { n: mi(hit), unit: u.word, name: v.name, meter: u.meter });
    if ((hit = crossed(mid))) return line(['{n} {unit} on {name}. Halfway to legendary.', '{name} rolled past {n}. Still going strong.'], after, { n: mi(hit), unit: u.word, name: v.name });
    if ((hit = crossed(small))) return line(['{name} just rolled over {n}. Nice round number.', 'Another {step} down. {n} on the {meter}.', '{n}! I love watching all those zeros line up.'], after, { n: mi(hit), step: mi(small), name: v.name, meter: u.meter });
    if (v.unit !== 'hr') {
      if (isRep(after)) return `${mi(after)}. All the same digit! You only get to see that once.`;
      if (isPal(after)) return `${mi(after)} reads the same backwards. I notice these things.`;
      for (let n = Math.floor(before) + 1; n <= after && n - before < 2000; n++) if (isRep(n)) return `You passed ${mi(n)} since last time. Hope you looked down for it.`;
      if (after - before >= 1500) return line(['{n} {unit} since last time. Somebody took a road trip.', 'That is {n} {unit} in one go. Where did you two get off to?'], after, { n: mi(after - before), unit: u.word });
    }
    return null;
  }
  const FUEL_BEST = ['{econ} {label}! Best tank on record for {name}.', 'New record: {econ} {label}. Whatever you did, keep doing it.'];
  const FUEL_GOOD = ['{econ} {label}. Better than your usual {avg}.', 'Nice tank. {econ} {label} against an average of {avg}.'];
  const FUEL_BAD = ['{econ} {label}, down from your usual {avg}. Lots of idling or short trips lately? If not, check the tire pressure.', 'Thirsty tank: {econ} {label} against {avg}. Tire pressure and the air filter are the cheap suspects.'];
  const FUEL_FIRST = ['First fill-up logged. Give me one more full tank and I can do the math.', 'Got it. Economy shows up after the next full tank.'];

  // ---- screen lines ----
  const VIEW = {
    quests: ['Here is everything on my list for this {ride}, worst first.', 'The quest board. Red ones first, if you please.', 'My whole list for {name}. Top is most urgent.'],
    log: ['What\'d you get done? Check off everything from this visit.', 'Tell me what got done. Tick every item from this visit.', 'Good. Write it down before you forget what it cost.'],
    'log-edit': ['Fixing the paperwork? Go ahead.', 'Corrections are fine. I use pencil too.'],
    history: ['Every job on record. A paper trail is a beautiful thing.', 'The full history. This is what sells a {ride} someday.', 'All of it, newest first. Tap + FILE to add a receipt.'],
    schedule: ['These are the intervals I go by. Your owner\'s manual has the final say, so tweak them to match.', 'My schedule for {name}. The manual outranks me. Edit anything that differs.'],
    'schedule-form': ['Leave {word} or months blank if it only goes by one of them.', 'Whichever comes first is how I count. Blank means I ignore that one.'],
    garage: ['Your garage. Pick what we are talking about, or add another.', 'The whole fleet. Who are we working on?'],
    'vehicle-new': ['Tell me about your ride. Only the name is required.', 'New one! Got a VIN? Hit DECODE and I will fill in the rest.', 'Pick a body and a paint color. I want to recognize it when it pulls in.'],
    'vehicle-edit': ['Change the details here.', 'New paint? New plate? Update it here.'],
    'vehicle-share': ['Share {name} with someone. Pick what they may do first, then pick them. I don\'t send messages, so tell them yourself.'],
    import: ['Got records from somewhere else? Hand me the file. I\'ll show you what I read before I keep any of it.', 'A spreadsheet of old jobs? Pick the file and check my reading of it before you say yes.'],
    outbox: ['These are saved on this device and still waiting for a signal. I\'ll send them the moment I can.', 'Nothing here is lost. It goes out when the signal is back.'],
    stats: ['Here is the damage. Cheaper than a new engine, I promise.', 'The numbers. Maintenance always looks expensive until you price the alternative.', 'Every dollar accounted for. That is rarer than you would think.'],
    options: ['Settings, backups and DLC packs. Back up now and then: I have seen hard drives die younger than timing belts.', 'The back office. Themes, sound, reminders, backups.', 'Mind the wiring back here. And take a backup while you are at it.'],
    odometer: ['Read me the number on the dash.', 'What is the odometer showing?'],
    hours: ['Read me the hour meter.', 'What does the hour meter say?'],
    fuel: ['Log every fill-up and I\'ll work out your {econ}. Each one counts as a meter reading too.', 'Fill-ups go here. Two full tanks and I can tell you your {econ}.', 'Gallons in, miles out. I do the division.'],
    trips: ['Every drive the dongle saw. How far and how long, not where.', 'Where you went is your business. I just count the miles.'],
    glovebox: ['The glovebox: dates you can\'t miss, the part numbers you always have to look up, and recalls.', 'Everything you would dig through the glovebox for, minus the napkins.', 'Renewals, specs and recalls. The boring stuff that saves you later.'],
    'date-form': ['Give it a repeat and I\'ll roll it forward each time you mark it done.', 'Yearly things get a 12. One-offs, leave it blank.'],
    'spec-form': ['Copy it off the box or out of the manual. I won\'t guess at part numbers.', 'Write down what is actually on the {ride}, not what the internet says fits.'],
    trophies: ['Your trophy shelf. Keep at it.', 'The trophy case. Earn a few and I will put cups on my shelf out front.', 'Not bad. The dashed ones are still up for grabs.'],
  };

  // ---- idle talk ----
  const TIPS = {
    car: [
      'Check your tire pressure once a month. The right number is on the sticker inside the driver door, not on the tire.',
      'Squealing when you brake? That is the wear indicator talking. Come see me.',
      'Keep your receipts. A full service history is worth real money at trade-in time.',
      'Wiper blades streaking? They are cheap. Swap them before the next big storm.',
      'Short trips are hard on oil. If that is most of your driving, change it sooner.',
      'A penny in the tread: if you can see all of Lincoln\'s head, it is time for tires.',
      'Top off the washer fluid. Future you will be grateful.',
      'Check your spare tire pressure too. Nobody ever does.',
      'A new noise is the car talking. Note when it happens: braking, turning, cold, hot. That is half the diagnosis.',
      'Tighten the gas cap until it clicks. A loose one can turn on the check engine light.',
      'A puddle under the car? Clear water near the front on a hot day is just the A/C. Anything with color, come see me.',
      'Know where your jack and lug wrench are before you need them in the dark.',
      'Walk around the car once a month with the lights on. Bulbs burn out without telling you.',
      'Washing the underside after a salty winter is the cheapest rust prevention there is.',
      'If the steering wheel shakes at highway speed, a tire probably needs balancing.',
      'Do not ignore a flashing check engine light. Steady means soon. Flashing means now.',
      'Wax is not just for looks. It is sunscreen for paint.',
      'Brake fluid absorbs water over time. It has a schedule too, and people forget it.',
    ],
    truck: ['Towing counts as severe service. If you pull a trailer often, shorten the oil and transmission intervals.', 'Check the hitch pin and safety chains every single time. Habit beats luck.', 'A bed full of mulch is still a load. Tire pressure for hauling is on the door sticker.'],
    moto: ['Check tire pressure before every ride. Two contact patches is not a lot.', 'A dry, kinked chain eats sprockets. Clean and lube it regularly.', 'Squeeze the brake lever before you roll. Every time.', 'Park it for the winter with a full tank, stabilizer, and the battery on a tender.'],
    rv: ['Check the roof seams twice a year. Water gets in long before you see it inside.', 'Know your height. Write it on a sticker on the dash.', 'RV tires age out before they wear out. Check the date code.', 'Run the generator under load once a month so it is ready when you need it.'],
    jeep: ['After water crossings, check the differential oil. Milky means water got in.', 'Re-torque the lug nuts after any wheel has been off.'],
    boat: [
      'Flush the engine with fresh water after every salt or brackish run.',
      'No steady stream from the tell-tale? Shut it down. That is your cooling water.',
      'Put the drain plug in. Then check that you put the drain plug in.',
      'Fuel with ethanol goes stale fast. Use stabilizer if she is going to sit.',
      'Check the trailer lights and tire pressure before every tow, not after.',
      'Flares and extinguishers have dates on them. Read them once a season.',
      'Fishing line behind the prop will eat a seal. Pull the prop once a year and look.',
      'Run the blower before you start an inboard. Every time.',
      'A float plan is just telling someone where you are going and when you will be back. Do it.',
      'Carry a spare prop and the wrench to change it. The rock does not care how far from the ramp you are.',
      'Trailer bearings live a hard life: hot from the road, then dunked. Feel the hubs at every fuel stop.',
      'Life jackets only work if they fit and are on board. Count them before you count the fishing rods.',
    ],
    sail: ['Check the standing rigging for broken strands at the terminals. That is where it starts.', 'Rinse the winches and give them a service once a season. They will thank you in a blow.'],
    jetski: ['Flush it after every ride. Salt and sand do their damage while it sits.', 'Clip the lanyard to you, not the handlebar.'],
    offroad: [
      'A dirty air filter is the fastest way to kill an engine in the dust. Clean it often.',
      'Check lug nuts and axle nuts before a big ride. Vibration loosens everything.',
      'Tire pressure is low on these, and a couple of PSI changes everything. Use a low-pressure gauge.',
      'Mud holds water against bearings and seals. Wash it off before it bakes on.',
      'Keep the battery on a tender when it sits.',
      'A torn CV boot is a cheap fix today and a whole axle next month.',
      'Stale fuel gums up small engines. Run stabilizer or drain it for storage.',
      'Pack a tow strap, a plug kit and a small pump. Trails do not have shoulders.',
      'Tell someone which trail you are on. Cell bars thin out fast.',
      'Check the coolant overflow before a hot ride. Slow, technical riding makes heat with no airflow.',
    ],
    dirtbike: ['Check spoke tension by tapping them. A dull thud means a loose one.', 'Clean and oil the air filter after every dusty ride. No exceptions.', 'Chain slack matters. Too tight is as bad as too loose.'],
    utv: ['Blow out the clutch housing now and then. Belt dust builds up.', 'Belts hate heat. Use low range for slow, heavy pulling.'],
  };
  const SEASON_TIPS = {
    winter: ['Tire pressure drops with the temperature. Check it on the first cold morning.', 'A weak battery shows itself on the first cold start. If it cranked slow last week, test it.', 'Keep the tank at least half full in winter. Less condensation, more margin.', 'Wiper fluid: make sure it is the kind that does not freeze.'],
    spring: ['Spring cleaning: wash off the winter salt, especially underneath.', 'Pollen clogs cabin filters fast. If the vents smell musty, there is your answer.', 'Check the wipers after winter. Ice is hard on rubber.'],
    summer: ['Heat is harder on batteries than cold. The cold just finishes the job.', 'Check the coolant level before a road trip. Only when the engine is cool.', 'Hot pavement raises tire pressure. Set it in the morning, cold.', 'A sunshade does more for your dashboard than any cleaner.'],
    fall: ['Wet leaves are as slick as ice. Mind your braking distance.', 'Fall is the time to test the battery and the heater, before you need them.', 'Check all your lights. It is getting dark earlier.'],
  };
  // Light, affectionate, and never about reliability lawsuits.
  const MAKES = {
    toyota: ['A Toyota. Do the basics and it will outlast us both.'],
    honda: ['Hondas reward people who keep up with the maintenance minder.'],
    ford: ['Built Ford Tough still needs oil. I checked.'],
    chevrolet: ['A Chevy. Like a rock, as long as someone remembers the fluids.'],
    jeep: ['It\'s a Jeep thing. So is checking the diff fluid after you play in the mud.'],
    subaru: ['A Subaru. Let me guess: there is a dog and a roof rack involved.'],
    mazda: ['Zoom zoom. Still needs tire rotations, though.'],
    volkswagen: ['A VW. Read the oil spec on the cap, they are particular about it.'],
    bmw: ['The ultimate driving machine deserves the ultimate maintenance record.'],
    tesla: ['No oil changes on that one. It still has tires, brakes, wipers and cabin filters, so I still have a job.'],
    harley: ['A Harley. I heard you coming.'],
    'harley-davidson': ['A Harley. I heard you coming.'],
    yamaha: ['Yamaha. They make pianos too. I prefer the ones with engines.'],
    polaris: ['A Polaris. Keep an eye on that drive belt.'],
    ram: ['A Ram. If it is the diesel, mind the fuel filters.'],
    gmc: ['GMC. Professional grade. Let us keep the records that way too.'],
    nissan: ['A Nissan. If it has the CVT, do not skip the fluid service.'],
    hyundai: ['Long warranty on those. Keep the records and it stays that way.'],
    kia: ['Long warranty on those. Keep the records and it stays that way.'],
  };
  const JOKES = [
    'I told a customer his blinker fluid was low once. He believed me. I felt bad for a week.',
    'Why do I keep a clipboard? Because "I think I did that last spring" is not a service record.',
    'People ask if I have ever cross-threaded a bolt. I say: never the same bolt twice.',
    'The 10mm socket is not lost. It is on an adventure.',
    'My favorite sound is a torque wrench click. Second favorite: the lunch bell.',
    'There are two kinds of fasteners: the ones that come off easy, and the last one.',
    'A check engine light is not a suggestion, but it is not a verdict either.',
    'I name every car that comes in here. Yours I call "the organized one."',
    'I have a mustache so I look trustworthy. The record keeping is the part that actually is.',
    'Somebody asked me what the best oil is. The best oil is the one that got changed on time.',
  ];
  const POKE = [
    'Hey! Watch the mustache.', 'That tickles.', 'I am working here.', 'Yes? I am right here.', 'Poke the screen all you want, the oil still needs changing.',
    'You know I can feel that, right?', 'This hat is load-bearing. Careful.', 'If you are looking for a secret, the secret is regular maintenance.',
    'Okay, okay. One more and I am charging shop rate.', 'Did you need something, or are we just bonding?', '...', 'Fine. Here is a secret: I have never once found that 10mm socket.',
  ];
  const BACKWARDS = ['Meters don\'t run backwards, friend. Last I saw was {last}. If that one was a typo, delete it on the {screen} screen.', 'That is lower than the {last} I have on file. Meters only go one way. If the old reading was wrong, delete it on the {screen} screen.'];
  const JUMP = ['Whoa, that\'s {n} {word} since last time. You sure about {now}?', '{n} {word} in one go? Just checking before I write down {now}.'];

  // ---- the crew. Gus is the voice everything above is written in. The other two bring their own hellos,
  // welcomes, praise and comebacks, and share the rest of the shop talk.
  const no = (pool, re) => pool.filter((l) => !re.test(l));
  const VOICES = {
    gus: { name: 'GUS', blurb: 'Dad jokes, a load-bearing hat, and thirty years of clipboards.' },
    rosie: {
      name: 'ROSIE', blurb: 'Ran a race shop. Fast hands, straight answers, zero patience for skipped oil changes.',
      HELLO: {
        morning: ['Morning. Let\'s get to it.', 'You\'re early. Good.', 'Morning! Bay is clear.'],
        afternoon: ['Afternoon.', 'Hey. Good timing.', 'There you are.'],
        evening: ['Evening.', 'Evening. Quick one before I lock up?', 'Still going? Same.'],
        night: ['Night shift, huh? Me too.', 'Late. The good work always is.'],
      },
      WELCOME: ['I\'m Rosie. I used to keep race cars alive on a deadline, so your daily driver is in good hands. What are we working on?', 'Rosie. I keep the records, you turn up. Deal? What are we starting with?'],
      STATUS: {
        clean: ['{name} is clean. Nothing due.', 'Nothing on the board for {name}. That is how it should look.', '{name} would pass my tech inspection. Go drive.'],
        over: ['{name} has {over} overdue. Let\'s fix that.', '{over} past due on {name}. Not on my watch.'],
      },
      PRAISE: ['Done and logged. That\'s how you do it.', 'Logged. Clean work.', 'In the book. Next.', 'Good. Every record is money in the bank at resale.', 'That\'s a pit-stop time. Nice.'],
      POKE: ['Hands off the bandana.', 'I\'m torquing something. Give me a second.', 'Yes?', 'Poking me does not rotate your tires.', 'You\'re lucky I like you.', 'I timed that. Slow.',
        'If you want a secret: clean as you go.', 'One more and you\'re sweeping the bay.', '...', 'Fine. The secret is I label every bolt.'],
      JOKES: [...no(JOKES, /mustache/), 'In the pits you get twelve seconds. In your driveway you get all Saturday. Use it.', 'I have never lost a 10mm socket. I have six. Lugnut the cat has the seventh.',
        'People ask why the bandana. It has polka dots. That is the whole reason.'],
      LOOK: { again: ['New look? The wall has room.', 'Changing it up. I respect a refresh.'] },
    },
    abayomi: {
      name: 'ABAYOMI', blurb: 'Big smile, sharp eye. Finds the rattle nobody else can hear.',
      HELLO: {
        morning: ['Good morning!', 'Morning, morning! Good to see you.', 'Ah, there you are. Good morning!'],
        afternoon: ['Good afternoon!', 'Hey! Welcome back.', 'Good to see you, my friend.'],
        evening: ['Good evening!', 'Evening! How was the drive in?', 'Hey, you made it.'],
        night: ['Up late! So am I.', 'Night owl. The shop is quiet, I like it.'],
      },
      WELCOME: ['I\'m Abayomi. I listen to cars for a living, and I write everything down. What are we working on?', 'Abayomi. Welcome to the shop! Tell me about your car and I will keep it happy.'],
      STATUS: {
        clean: ['{name} is all caught up. Beautiful.', 'Nothing due on {name}. That is a happy machine.', '{name} is in great shape. Enjoy the drive.'],
        over: ['{name} has {over} overdue. No stress, we will sort it.', '{over} overdue on {name}. Let us take care of it together.'],
      },
      PRAISE: ['Yes! That is in the books.', 'Wonderful. Logged.', 'Well done. The car felt that.', 'Logged. You are making my job easy.', 'Excellent work. Truly.'],
      POKE: ['Careful, the glasses!', 'Ha! That tickles.', 'Yes, my friend?', 'I am listening to an engine. Shh.', 'You can poke, but the oil still needs changing.', 'Mind the hair. It took effort.',
        'A secret? Listen before you wrench.', 'One more and I am putting you to work.', '...', 'Okay, okay. The secret is I hum while I work. Now you know.'],
      JOKES: [...no(JOKES, /mustache/), 'People say I clean up nice. The floral tie is in my locker. The coveralls are for you.', 'I can tell a bad wheel bearing from across the parking lot. It is a gift and a curse.',
        'Lugnut the cat supervises. Her notes are mostly about lunch.'],
      LOOK: { again: ['A new look! Let me see.', 'Changing it up? I like the confidence.'] },
    },
  };

  // What the crew says about particular cars they know.
  const RIDE_LINES = {
    mustang68: ['A \'68 fastback. Take your time leaving, I like the sound.', 'Carburetors need love. So does everything else on a car this age, and it is worth it.'],
    impala67: ['A \'67 Impala, four doors, all that trunk. I will not ask what is in it.', 'Big block, long road trips. Keep the oil fresh and it will outlast both of us.', 'Somebody left salt in the door pockets. Bad for the floor pans, just so you know.'],
    delorean: ['Stainless panels: no wax, no rust, every fingerprint.', 'I service oil, coolant and brakes. Anything that needs 1.21 of something is on you.', 'Mind the door struts. Gullwings are heavy when they get tired.'],
    transam: ['Shaker hood, gold wheels. Keep the T-tops sealed and one eye on the mirror.', 'Eastbound and overdue is no way to run a V8.'],
    beetle: ['Air-cooled: no coolant to check, so we check the valves instead.', 'I swear this one moved on its own. Parking brake, please.'],
    db5: ['A DB5. I looked for the ejector seat button. Purely professional interest.', 'Wire wheels: lovely to look at, an afternoon to clean.', 'Shaken or stirred, the suspension bushings still wear out.'],
    caddy59: ['Fins, a beacon and three tons of Cadillac. Who am I going to call? The parts counter.', 'It is long enough to need its own bay. Worth it.'],
    wrx: ['That wing is doing real work. So is the turbo: change the oil on time.', 'A boxer rumble. I heard it from the street.'],
    k5: ['Top off, roll cage, big tires. Check the lug torque after every trail day.', 'A K5. They do not make them like this any more.'],
    silverado: ['A 2500HD diesel. Mind the fuel filter and it will pull anything.', 'One tan door. Every truck needs a story.'],
    ram: ['Single cab, long bed. An honest truck.', 'Long bed Ram. Grease the front end and it will outlast the both of us.'],
    rav4: ['A RAV4. Do the basics and it will never surprise you.'],
    qx60: ['The QX60 has a CVT. Do not skip its fluid service.'],
    enclave: ['Three rows in the Enclave. Check the tire pressures before a full-house road trip.'],
    sonata: ['A Sonata. Keep the oil changes regular and keep the receipts.'],
    bowrider: ['The bowrider. Flush the sterndrive after every outing.'],
    convertible: ['Top down weather is the best weather. Clear the drain channels so the trunk stays dry.'],
    trailer: ['Check the trailer tires for age, not just tread. They time out before they wear out.', 'Repack those wheel bearings every season.'],
    scooter: ['Small wheels find every pothole. Keep the pressures right.'],
    sportbike: ['Check chain slack and tire pressure before every ride. It takes two minutes.'],
    snowmobile: ['Check the track tension and the slides before the first snow.'],
    fishing: ['Rinse the reels and the trailer too. Salt gets everywhere.'],
  };
  const CAT = ['That is Lugnut. She came with the building.', 'Lugnut the cat has knocked exactly one drain pan over. We do not talk about it.', 'If you cannot find the 10mm socket, ask Lugnut.'];

  /** The rotating tips for a vehicle on a given day: its own kind first, then the general ones. */
  function tipsFor(v, env) {
    const out = [];
    const make = MAKES[String(v.make || '').trim().toLowerCase()];
    if (make) out.push(...make);
    out.push(...(RIDE_LINES[v.style] || []));
    if (v.plate && /[A-Z]/.test(v.plate) && !/\d{3}/.test(v.plate)) out.push(fmt(PLATE[hash(v.plate) % PLATE.length], { plate: v.plate })); // only a vanity plate gets a comment
    if ((v.type || 'car') === 'car') out.push(CAT[hash(env.month + ':' + v.id) % CAT.length]);
    out.push(...(TIPS[v.style] || []));
    out.push(...(SEASON_TIPS[env.season] || []));
    const base = TIPS[v.type] || TIPS.car;
    for (let i = 0; i < base.length; i++) { out.push(base[i]); if (i % 4 === 3) out.push(api.JOKES[(i >> 2) % api.JOKES.length]); }
    out.push(...api.JOKES.slice(Math.ceil(base.length / 4)));
    // shuffle the same way all day
    const seed = hash(env.month + '-' + env.day + ':' + v.id);
    return out.map((t, i) => [hash(t) ^ seed, i, t]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  }

  // The character creator.
  const LOOK = {
    intro: [
      'New face in the shop! Everybody who works here gets a spot on the wall. Show me who I\'m working with.',
      'Before we touch a wrench: the shop needs your picture for the wall. Make it look like you. Or don\'t.',
      'House rule: every mechanic gets a badge photo. Pick your look and I\'ll hang it up.',
    ],
    again: ['Changing it up? The wall has room for a new photo.', 'A new look. I\'ve had this hat since the nineties, but you do you.'],
    hair: [
      'The buzz. Nothing to catch in a fan belt. Smart.',
      'Short and tidy. Shop approved.',
      'Long hair. Tie it back near anything that spins, yeah?',
      'A MOHAWK. The cat is going to love this.',
      'Curls! That\'s more hair than I\'ve had since high school.',
      'The bun. Practical. Keeps it out of the oil.',
      'Bald. Aerodynamic. I respect it.',
    ],
    extra: [
      'Clean and simple.',
      'Glasses. Good, you can read the torque specs for me.',
      'Shades indoors. Bold. The garage isn\'t THAT bright.',
      'Nice cap. Not as nice as mine, but nice.',
      'A bow! Fanciest mechanic this shop has ever had.',
    ],
    shirt: ['That colour hides grease about as well as any.', 'Sharp shirt. Give it a week in here.', 'Good pick. Matches nothing in my toolbox, and that\'s fine.'],
    skin: ['Looking more like you already.'],
    hair_color: ['Now that\'s a colour.', 'Suits you.', 'I had hair that colour once. Briefly.'],
    done: [
      '{name}, you\'re on the wall. Up top!',
      'That\'s a good-looking mechanic, {name}. High five!',
      'Photo\'s up. Welcome to the crew, {name}!',
    ],
    doneAnon: ['You\'re on the wall. Up top!', 'That\'s a good-looking mechanic. High five!'],
  };

  // ---- 1.3: visitors, the radio, the wash bay, the shop counter and other fun
  const VISITORS = {
    driver: ['Parts delivery. Sign here. No, I did not order a left-handed wrench. Again.', 'That is the brake cleaner. Leave it by the bench, thanks.', 'Delivery! If it rattles, it was like that when it got here.'],
    neighbor: ['The neighbor is returning my floor jack. Only three weeks late.', 'Next door borrowed the torque wrench. It came back clean, so I am suspicious.', 'Neighbor says hi, and asks what that noise in their car is. Everyone asks.'],
    gus: ['Gus stopped by to check my clipboard. It passed. Barely, he says.', 'Gus says the coffee here is worse than his. He drank two cups.'],
    rosie: ['Rosie timed my last oil change. I am not telling you the number.', 'Rosie dropped in. She re-sorted my sockets without asking. They are better now.'],
    abayomi: ['Abayomi came by, listened to your engine for two seconds and nodded. That is good news.', 'Abayomi is here. He says something in the bay is humming. It is him.'],
  };
  const RADIO = [
    ['Shop FM. The classics: this loop, and this loop again.', 'Back to the usual station. My wrench hand knows the tempo.'],
    ['Low and slow. Good for detail work and long thoughts.', 'This one makes every job take ten percent longer. Worth it.'],
    ['Rally stage! Careful, I torque things faster to this.', 'Fast station. Do not blame me if the tires get rotated twice.'],
  ];
  const STATIONS = ['SHOP FM', 'LOW AND SLOW', 'RALLY STAGE'];
  const WASH_ASK = ['{name} is wearing half the county. Tap the car and grab a sponge.', 'I can write "WASH ME" in that dust, or you can tap the car and scrub.'];
  const WASH_DONE = ['Look at that shine. It does nothing for the engine and everything for morale.', 'Clean! I can see my moustache in it. Or somebody\'s.', 'Spotless. It will rain tomorrow, that is the rule.'];
  const KONAMI = ['Up, up, down, down... you know the code! Flames for {name}, on the house, for today.', 'Cheat code accepted. Flames add five horsepower. That is not true, but it feels true.'];
  const SHOP_BUY = { plant: 'A plant! I will try not to water it with coolant.', clock: 'A clock. Now you can see exactly how long you have been putting things off.', poster: 'That poster makes the wall look ten miles an hour faster.',
    checker: 'Chequered floor! Now every oil change is a pit stop.', dog: 'A shop dog. Lugnut the cat has been informed and is not speaking to me.', pump: 'A vintage pump. It does not work, which also makes it the cheapest fuel in town.', arcade: 'An arcade cabinet. Productivity in this shop is finished. High score is mine, by the way.' };
  const SHOP_POOR = ['You are {n} points short. Points come from real work: log a service or a fill-up.', 'Not yet: {n} more points. The car knows a way you could earn them.'];
  const PLATE = ['"{plate}". Did the plate office laugh, or just you?', 'I read "{plate}" out loud by accident. Good plate.', 'With a plate like "{plate}" you had better keep the rest of it clean.'];
  const STICKER_NEW = ['New sticker for {name}: {sticker}. I put it on straight. Mostly.'];
  const CARD = ['One share card, hot off the press. Brag responsibly.'];

  const api = {
    VISITORS, RADIO, STATIONS, WASH_ASK, WASH_DONE, KONAMI, SHOP_BUY, SHOP_POOR, PLATE, STICKER_NEW, CARD,
    LOOK, JOKES, pick, line, fmt, ride, kindOf, milestone, tipsFor, TITLES, LEVEL_UP, TAGLINES,
    HELLO, HELLO_EVENT, HELLO_SEASON, HELLO_TYPE, AWAY, STATUS, WELCOME,
    ODO_FIRST, ODO_STALE, OVER_MILD, OVER_BAD, OVER_SEVERE, SOON, UNKNOWN, DATE_SOON, DATE_LATE, CODE, BATTERY, STRAY, RECALL_OPEN, RECALL_ASK, NUDGE,
    PRAISE, PRAISE_KIND, PRAISE_FIRST, PRAISE_DIY, PRAISE_PRICEY, PRAISE_BIG, PRAISE_CLEAN,
    FUEL_BEST, FUEL_GOOD, FUEL_BAD, FUEL_FIRST, VIEW, POKE, BACKWARDS, JUMP,
  };
  // Switch whose voice the pools above speak in. Anything a mechanic has not rewritten stays as Gus wrote it.
  const BASE = { HELLO, WELCOME, STATUS, PRAISE, POKE, JOKES, LOOK };
  api.CREW = Object.fromEntries(Object.entries(VOICES).map(([k, v]) => [k, { name: v.name, blurb: v.blurb }]));
  api.use = (id) => {
    const v = VOICES[id] || VOICES.gus;
    api.who = VOICES[id] ? id : 'gus';
    api.NAME = v.name;
    for (const [k, base] of Object.entries(BASE)) api[k] = Array.isArray(base) ? v[k] || base : { ...base, ...(v[k] || {}) };
  };
  api.use('gus');
  return api;
})();

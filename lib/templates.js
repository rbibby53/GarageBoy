'use strict';

// Starter maintenance schedules applied to new vehicles. These are general
// starting points, not factory schedules: every item is editable in the app
// and should be checked against the owner's manual.
// `interval` is in the vehicle's meter unit (miles or engine hours).

// Follows the general pattern of Toyota's schedule for gas RAV4s.
const CAR = [
  { key: 'oil', name: 'OIL + FILTER', interval: 10000, interval_months: 12, notes: 'Synthetic oil. Halve the interval for towing, dusty roads or lots of short trips.' },
  { key: 'rotate', name: 'TIRE ROTATION', interval: 5000, interval_months: 6, notes: 'Check pressures and tread depth while you are at it.' },
  { key: 'brakes', name: 'BRAKE INSPECTION', interval: 15000, interval_months: 18, notes: 'Pads, rotors, lines and hoses.' },
  { key: 'cabin', name: 'CABIN AIR FILTER', interval: 30000, interval_months: 36, notes: 'Sooner if the vents smell musty or airflow drops.' },
  { key: 'engineair', name: 'ENGINE AIR FILTER', interval: 30000, interval_months: 36, notes: 'Sooner in dusty conditions.' },
  { key: 'brakefluid', name: 'BRAKE FLUID', interval: 30000, interval_months: 36, notes: 'Common shop recommendation. Check your manual: not every maker lists an interval.' },
  { key: 'wipers', name: 'WIPER BLADES', interval: null, interval_months: 12, notes: '' },
  { key: 'battery', name: '12V BATTERY TEST', interval: null, interval_months: 12, notes: 'Most parts stores test for free.' },
  { key: 'coolant', name: 'ENGINE COOLANT', interval: 100000, interval_months: 120, notes: 'First change is usually the long one; later changes come sooner. Check your manual.' },
  { key: 'plugs', name: 'SPARK PLUGS', interval: 120000, interval_months: 144, notes: 'Iridium plugs. Check your manual.' },
];

// Generic four-stroke outboard / sterndrive, in engine hours.
const BOAT = [
  { key: 'oil', name: 'ENGINE OIL + FILTER', interval: 100, interval_months: 12, notes: 'Most makers say every 100 hours or once a season, whichever comes first.' },
  { key: 'gearlube', name: 'GEARCASE OIL', interval: 100, interval_months: 12, notes: 'Milky oil means water is getting past a seal.' },
  { key: 'fuelfilter', name: 'FUEL FILTER / SEPARATOR', interval: 100, interval_months: 12, notes: '' },
  { key: 'impeller', name: 'WATER PUMP IMPELLER', interval: 300, interval_months: 36, notes: 'Sooner if you run in sand or silt, or the tell-tale stream gets weak.' },
  { key: 'plugs', name: 'SPARK PLUGS', interval: 300, interval_months: 36, notes: 'Check your engine manual.' },
  { key: 'anodes', name: 'ANODES', interval: null, interval_months: 12, notes: 'Replace when about half gone.' },
  { key: 'prop', name: 'PROP + SHAFT GREASE', interval: null, interval_months: 12, notes: 'Pull the prop and check for fishing line behind it.' },
  { key: 'battery', name: 'BATTERY TEST', interval: null, interval_months: 12, notes: '' },
  { key: 'bearings', name: 'TRAILER BEARINGS', interval: null, interval_months: 12, notes: 'Repack or check the hubs, plus trailer tires and lights.' },
  { key: 'safety', name: 'SAFETY GEAR CHECK', interval: null, interval_months: 12, notes: 'Flare dates, extinguisher gauge, life jackets, horn.' },
  { key: 'winterize', name: 'WINTERIZE', interval: null, interval_months: 12, notes: 'Fog the engine, stabilize the fuel, drain what can freeze.' },
];

// Generic ATV / UTV / dirt bike, in engine hours. Intervals vary a lot between
// machines (race bikes want oil far more often), so check the manual.
const OFFROAD = [
  { key: 'oil', name: 'ENGINE OIL + FILTER', interval: 50, interval_months: 6, notes: 'Varies a lot by machine. Race bikes want it far more often.' },
  { key: 'airfilter', name: 'AIR FILTER SERVICE', interval: 25, interval_months: 6, notes: 'After every dusty ride, honestly.' },
  { key: 'grease', name: 'GREASE FITTINGS', interval: 25, interval_months: 6, notes: 'Suspension pivots and driveshaft.' },
  { key: 'drive', name: 'CHAIN / BELT CHECK', interval: 50, interval_months: 6, notes: 'Chain tension and sprockets, or CVT belt wear.' },
  { key: 'boots', name: 'CV BOOTS + SUSPENSION', interval: 50, interval_months: 6, notes: 'Torn boots, loose ball joints, wheel bearings, lug nuts.' },
  { key: 'gearoil', name: 'DIFF + TRANS FLUID', interval: 100, interval_months: 12, notes: '' },
  { key: 'plug', name: 'SPARK PLUG', interval: 100, interval_months: 24, notes: '' },
  { key: 'brakefluid', name: 'BRAKE FLUID', interval: null, interval_months: 24, notes: '' },
  { key: 'coolant', name: 'COOLANT', interval: null, interval_months: 24, notes: 'Liquid-cooled machines only.' },
  { key: 'battery', name: 'BATTERY TEST', interval: null, interval_months: 12, notes: 'Keep it on a tender in the off season.' },
];

const TYPES = {
  car: { label: 'CAR / TRUCK', unit: 'mi', units: ['mi', 'km'], dlc: null, schedule: CAR },
  boat: { label: 'BOAT', unit: 'hr', units: ['hr'], dlc: 'boats', schedule: BOAT },
  offroad: { label: 'OFF-ROAD', unit: 'hr', units: ['hr', 'mi', 'km'], dlc: 'offroad', schedule: OFFROAD },
};

// Schedules are written in the type's native unit (miles for cars, hours for the
// rest). Convert for a vehicle tracked another way: 1.6 km per mile, and for an
// off-road machine on its odometer a rough 10 miles (16 km) per engine hour.
const FACTOR = { 'mi>km': 1.6, 'hr>mi': 10, 'hr>km': 16 };
function scheduleFor(type, unit) {
  const t = TYPES[type] || TYPES.car;
  const k = FACTOR[`${t.unit}>${unit}`] || 1;
  return t.schedule.map((s) => ({ ...s, interval: s.interval != null ? Math.round(s.interval * k) : null }));
}

// Made-up history for trying the app out. Dates are relative to today so the
// demo always shows a mix of overdue, due-soon, OK and unknown items.
function demoVehicle() {
  return {
    vehicle: { name: 'RAV4', year: 2019, make: 'Toyota', model: 'RAV4', trim: 'XLE', color: 'blue', type: 'car', unit: 'mi' },
    readings: [
      { daysAgo: 700, miles: 31900 },
      { daysAgo: 90, miles: 54000 },
      { daysAgo: 20, miles: 58240 },
    ],
    logs: [
      { daysAgo: 520, odometer: 38100, title: '', items: ['oil', 'rotate'], cost: 89, shop: 'Dealer' },
      { daysAgo: 400, odometer: 41800, title: '', items: ['wipers'], cost: 32, shop: 'DIY' },
      { daysAgo: 340, odometer: 43650, title: '', items: ['rotate'], cost: 25, shop: 'Tire shop' },
      { daysAgo: 200, odometer: 48300, title: '', items: ['oil', 'rotate', 'brakes', 'cabin', 'engineair'], cost: 214, shop: 'Dealer', notes: 'Front pads at 6mm, rear at 7mm.' },
      { daysAgo: 150, odometer: 51020, title: 'NEW TIRES (SET OF 4)', items: [], cost: 780, shop: 'Tire shop', notes: 'Alignment included.' },
    ],
  };
}

module.exports = { TYPES, scheduleFor, demoVehicle };

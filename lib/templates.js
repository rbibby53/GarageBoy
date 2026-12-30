'use strict';

// Starter maintenance schedule applied to new vehicles. Intervals follow the
// general pattern of Toyota's schedule for gas RAV4s, but model years, hybrids
// and driving conditions differ: every item is editable in the app and should
// be checked against the owner's manual / maintenance guide.
const STANDARD_SCHEDULE = [
  { key: 'oil', name: 'OIL + FILTER', interval_miles: 10000, interval_months: 12, notes: 'Synthetic oil. Halve the interval for towing, dusty roads or lots of short trips.' },
  { key: 'rotate', name: 'TIRE ROTATION', interval_miles: 5000, interval_months: 6, notes: 'Check pressures and tread depth while you are at it.' },
  { key: 'brakes', name: 'BRAKE INSPECTION', interval_miles: 15000, interval_months: 18, notes: 'Pads, rotors, lines and hoses.' },
  { key: 'cabin', name: 'CABIN AIR FILTER', interval_miles: 30000, interval_months: 36, notes: 'Sooner if the vents smell musty or airflow drops.' },
  { key: 'engineair', name: 'ENGINE AIR FILTER', interval_miles: 30000, interval_months: 36, notes: 'Sooner in dusty conditions.' },
  { key: 'brakefluid', name: 'BRAKE FLUID', interval_miles: 30000, interval_months: 36, notes: 'Common shop recommendation. Check your manual: not every maker lists an interval.' },
  { key: 'wipers', name: 'WIPER BLADES', interval_miles: null, interval_months: 12, notes: '' },
  { key: 'battery', name: '12V BATTERY TEST', interval_miles: null, interval_months: 12, notes: 'Most parts stores test for free.' },
  { key: 'coolant', name: 'ENGINE COOLANT', interval_miles: 100000, interval_months: 120, notes: 'First change is usually the long one; later changes come sooner. Check your manual.' },
  { key: 'plugs', name: 'SPARK PLUGS', interval_miles: 120000, interval_months: 144, notes: 'Iridium plugs. Check your manual.' },
];

// Made-up history for trying the app out. Dates are relative to today so the
// demo always shows a mix of overdue, due-soon, OK and unknown items.
function demoVehicle() {
  return {
    vehicle: { name: 'RAV4', year: 2019, make: 'Toyota', model: 'RAV4', trim: 'XLE', color: 'blue' },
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

module.exports = { STANDARD_SCHEDULE, demoVehicle };

'use strict';

// Written after the search fixes and frozen before the first run.
module.exports = [
  { type: 'answer', question: 'I need to send back a kite I never opened. How many days do I have?', expected: 'returns.md' },
  { type: 'answer', question: 'How long does the standard warranty cover manufacturing defects?', expected: 'warranty-policy.txt' },
  { type: 'answer', question: 'What is the shipping charge if my order is under seventy-five dollars?', expected: 'shipping-and-delivery.txt' },
  { type: 'answer', question: 'What are the weekday hours for the customer support desk?', expected: 'support-hours.md' },
  { type: 'answer', question: 'How many days of extra coverage do registered owners receive?', expected: 'warranty-addendum.docx' },
  { type: 'answer', question: 'What price reduction is offered to authorized shops?', expected: 'dealer-terms.docx' },
  { type: 'answer', question: 'How much does the biggest kite in the catalog cost?', expected: 'price-list.pdf' },
  { type: 'answer', question: 'How long must I wait after applying ripstop tape?', expected: 'repair-guide.pdf' },
  { type: 'answer', question: 'What wind speeds can I safely fly the ordinary kite in?', expected: 'safety-checklist.md' },
  { type: 'answer', question: 'How much does the café charge for a table reservation?', expected: 'windows1252-notes.txt' },
  { type: 'answer', question: 'When do weekend classes begin and end in the winter?', expected: 'utf16-bulletin.txt' },
  { type: 'answer', question: 'How many degrees Celsius is the battery pack allowed to reach?', expected: 'long-field-manual.md' },
  { type: 'none', question: 'What is the warranty on the office printer?', expected: null },
  { type: 'none', question: 'How much is shipping to Canada?', expected: null },
  { type: 'none', question: 'What is the deadline to return a rental car?', expected: null },
  { type: 'none', question: 'Which airport is nearest to the factory?', expected: null },
  { type: 'none', question: 'What is the price of a bicycle helmet?', expected: null },
  { type: 'none', question: 'Does the café serve breakfast on Sundays?', expected: null },
  { type: 'none', question: 'How many vacation days does the manager get?', expected: null },
  { type: 'none', question: 'How much does a museum ticket cost?', expected: null }
];

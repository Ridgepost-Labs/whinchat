'use strict';

// Text used for indexing only. The passage stored and shown to the person remains
// exactly the source passage text with its original heading and file name fields.
function passageSearchText(passage) {
  if (!passage) return '';
  return [passage.fileName || '', passage.heading || '', passage.text || '']
    .filter(Boolean)
    .join('\n');
}

module.exports = { passageSearchText };

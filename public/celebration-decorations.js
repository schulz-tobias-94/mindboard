'use strict';

const celebrationArtwork = {
  hat: `<svg viewBox="0 0 64 64" focusable="false" aria-hidden="true">
    <path d="M8 52 27 13q3-6 7 0l22 36q3 6-4 8-20 6-41 0-5-1-3-5Z" fill="#B39DDB" stroke="#76609d" stroke-width="1.6"/>
    <path d="m23 22 4-9q3-6 7 0l10 17q-11 0-21-8Zm-8 17 4-9q14 11 31 11l5 8q-21 2-40-10Z" fill="#F4CC70"/>
    <path d="M32 13 55 49q3 5-4 7-5 2-11 2L29 14Z" fill="#76609d" opacity=".16"/>
    <path d="m15 48 10-22" fill="none" stroke="#fff" stroke-opacity=".44" stroke-width="2" stroke-linecap="round"/>
    <path d="M25 14c-6-1-6-8-2-9 0-5 6-6 8-3 5-2 9 2 7 6 3 4-1 8-5 7-3 3-7 2-8-1Z" fill="#fff1ba" stroke="#ae8550" stroke-width="1.2"/>
    <path d="M24 7q1-3 4-3" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>
  </svg>`,
  crown: `<svg viewBox="0 0 88 61" focusable="false" aria-hidden="true">
    <path d="M11 18q1-3 4-1l14 11q3 2 5-2l8-16q2-4 5 0l8 16q2 4 5 2l13-10q4-3 5 0l-6 29q-1 7-7 8H23q-6-1-7-8Z"
      fill="#F4CC70" stroke="#a76b2c" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M16 43q29 8 57 0l-2 7q-1 4-7 5H23q-5 0-6-5Z" fill="#dca653"/>
    <path d="M20 39q23 6 49 1M38 27l6-12" fill="none" stroke="#fff1bc" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M44 31q2 4 6 6-4 1-6 5-2-4-6-5 4-2 6-6Z" fill="#fff2b7"/>
    <g fill="#fbe19a" stroke="#a76b2c" stroke-width="1.4">
      <circle cx="12" cy="17" r="5"/><circle cx="44.5" cy="7" r="5.6"/><circle cx="77" cy="17" r="5"/>
    </g>
    <g fill="#fff5cc"><circle cx="11" cy="15.5" r="1.4"/><circle cx="43" cy="5.5" r="1.6"/><circle cx="76" cy="15.5" r="1.4"/></g>
  </svg>`
};

function celebrationOrnament(kind) {
  const ornament = document.createElement('span');
  ornament.className = 'celebration-ornament celebration-' + kind;
  ornament.innerHTML = celebrationArtwork[kind];
  return ornament;
}

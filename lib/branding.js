'use strict';
/** A school's own name and colour. The same rules are in src/js/core/worksheet.js, for worksheets inside links. */

const NAME = /^[\p{L}\p{M}\p{N} .,'’()&+-]{1,60}$/u;
const COLOUR = /^#[0-9a-f]{6}$/;
const MIN_CONTRAST = 4.5;   // against white: readable text, and a QR code that cameras can read

function contrastWithWhite(colour) {
  const [r, g, b] = [1, 3, 5].map(at => {
    const part = parseInt(colour.slice(at, at + 2), 16) / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

const cleanName = value => (typeof value === 'string' && NAME.test(value.trim()) ? value.trim() : '');

function cleanColour(value) {
  const colour = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return COLOUR.test(colour) && contrastWithWhite(colour) >= MIN_CONTRAST ? colour : '';
}

/** What a worksheet may say about its school, from anything. Null when there is nothing to say. */
function cleanBrand(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const brand = { plain: raw.plain === true, name: cleanName(raw.name), colour: cleanColour(raw.colour) };
  return brand.plain || brand.name || brand.colour ? brand : null;
}

/** The brand this customer has paid for. It is added by the server, so a request cannot choose it. */
function brandFor(access) {
  const features = access.features || [];
  const own = (features.includes('branding-setup') && access.customer && access.customer.branding) || {};
  return cleanBrand({ plain: features.includes('remove-branding'), name: own.name, colour: own.colour });
}

module.exports = { cleanBrand, cleanName, cleanColour, brandFor };

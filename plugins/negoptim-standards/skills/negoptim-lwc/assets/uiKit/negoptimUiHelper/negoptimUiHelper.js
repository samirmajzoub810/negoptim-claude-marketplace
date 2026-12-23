/**
 * negOptim UI kit helper: one formatter per data type, search, grouped columns and multi-selection.
 * Added by the negOptim plugin, do not edit in a project. Rule codes refer to the display rules document of 2026-12-18.
 */
import LOCALE from '@salesforce/i18n/locale';
import TIME_ZONE from '@salesforce/i18n/timeZone';

const IS_FRENCH = LOCALE.toLowerCase().startsWith('fr');
const isBlank = value => value === null || value === undefined || value === '';
// Apex Date values (yyyy-mm-dd) are calendar days: read as UTC so the day never shifts
const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value);
const datePart = (value, options) =>
    new Intl.DateTimeFormat(LOCALE, { timeZone: isDay(value) ? 'UTC' : TIME_ZONE, ...options }).format(new Date(value));
const capitalize = text => text.charAt(0).toUpperCase() + text.slice(1);

// E1: always 2 decimals
const formatQuantity = value => (isBlank(value) ? ''
    : new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value));
const formatPrice = (value, currencyCode) => (isBlank(value) ? ''
    : new Intl.NumberFormat(LOCALE, { style: 'currency', currency: currencyCode, minimumFractionDigits: 2 }).format(value));
// E2: Lun 22/12/26
const formatLineDate = value => (isBlank(value) ? ''
    : `${capitalize(datePart(value, { weekday: 'short' })).replace('.', '')} ${datePart(value, { day: '2-digit', month: '2-digit', year: '2-digit' })}`);
// E3: Mardi 22/12/2026 à 10h30
const formatDeadline = value => {
    if (isBlank(value)) return '';
    const day = `${capitalize(datePart(value, { weekday: 'long' }))} ${datePart(value, { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
    if (isDay(value)) return day;
    const time = datePart(value, { hour: '2-digit', minute: '2-digit' });
    return IS_FRENCH ? `${day} à ${time.replace(':', 'h')}` : `${day} ${time}`;
};
// D2: NAME First name; several people: the label given by the component
const formatPerson = (lastName, firstName) => [lastName?.toUpperCase(), firstName].filter(Boolean).join(' ');
const formatPeople = (names, severalLabel) => {
    const unique = [...new Set(names.filter(Boolean))];
    return unique.length > 1 ? severalLabel : unique[0] || '';
};
// E4: zone and place in one value, the zone is not repeated
const formatZonePlace = (zone, place) => {
    if (!zone || !place) return zone || place || '';
    const rest = place.toLowerCase().startsWith(zone.toLowerCase()) ? place.slice(zone.length).replace(/^[\s–-]+/, '') : place;
    return rest ? `${zone} – ${rest}` : zone;
};
// C6: null when no row has a value, so the total shows the empty sign and not 0
const sumOrNull = (rows, key) => {
    const values = rows.map(row => row[key]).filter(value => !isBlank(value));
    return values.length ? values.reduce((total, value) => total + Number(value), 0) : null;
};

// I2: no accents, no case, words combined with AND, every written form of a value
const normalizeText = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u00a0\u202f]/g, ' ').toLowerCase();
const quantityForms = value => (isBlank(value) ? [] : [value, String(value).replace('.', ','), formatQuantity(value), formatQuantity(value).replace(/\s/g, '')]);
const dateForms = value => (isBlank(value) ? []
    : [value, formatLineDate(value), formatDeadline(value), datePart(value, { day: 'numeric', month: 'long', year: 'numeric' })]);
const buildSearchText = values => normalizeText(values.flat().filter(value => !isBlank(value)).join(' | '));
const matchesSearch = (searchText, query) => normalizeText(query).split(/\s+/).filter(Boolean).every(word => searchText.includes(word));

// C1, C2, C4, C5: columns = [{ key, label, group, weight, kind: 'readonly'|'edit'|'ref', sticky, required, sub, visible }]
// groups = { groupKey: { label, color: 'slate'|'orange'|'cyan'|'green' } }
const buildColumns = (columns, groups) => {
    const shown = columns.filter(column => column.visible !== false);
    const totalWeight = shown.reduce((total, column) => total + column.weight, 0);
    const headers = shown.map(column => ({
        ...column,
        style: `width: ${((column.weight / totalWeight) * 100).toFixed(3)}%`,
        headClass: `ui-col-${column.kind || 'readonly'}${column.sticky ? ' ui-sticky' : ''}`
    }));
    const groupCells = [];
    shown.forEach(column => {
        const last = groupCells[groupCells.length - 1];
        if (last && last.group === column.group) {
            last.colspan += 1;
        } else {
            groupCells.push({ key: `${column.group}-${column.key}`, group: column.group, colspan: 1, label: groups[column.group].label, className: `ui-group ui-group-${groups[column.group].color}` });
        }
    });
    return { headers, groupCells };
};

// I5: selection = null (all) or an array of codes; back to null when everything is ticked
const compactSelection = (codes, allCodes) => (allCodes.every(code => codes.includes(code)) ? null : allCodes.filter(code => codes.includes(code)));
const isSelected = (selection, code) => selection === null || selection.includes(code);
const toggleSelection = (selection, changedCodes, checked, allCodes) => {
    const current = selection === null ? allCodes : selection;
    return compactSelection(checked ? [...current, ...changedCodes] : current.filter(code => !changedCodes.includes(code)), allCodes);
};
// labels = { all, none, several }; several contains {0}, for example "{0} selected products"
const selectionLabel = (selection, options, labels) => {
    if (selection === null) return labels.all;
    if (!selection.length) return labels.none;
    if (selection.length === 1) return options.find(option => option.value === selection[0])?.label || selection[0];
    return labels.several.replace('{0}', selection.length);
};

// I4: choosing "from" copies it to "to"; "to" stays editable; the two bounds never cross
const changeDateRange = (range, field, value) => {
    if (field === 'from') return { from: value, to: value };
    return { from: range.from && value && value < range.from ? value : range.from, to: value };
};

export {
    formatQuantity, formatPrice, formatLineDate, formatDeadline, formatPerson, formatPeople, formatZonePlace, sumOrNull,
    normalizeText, quantityForms, dateForms, buildSearchText, matchesSearch,
    buildColumns, isSelected, toggleSelection, selectionLabel, changeDateRange
};

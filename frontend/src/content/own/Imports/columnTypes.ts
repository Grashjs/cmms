import type { EntityType } from 'src/hooks/useImport';
import { assetStatuses } from 'src/models/owns/asset';
import type { ImportKeys } from 'src/models/owns/imports';
import { emailRegExp } from 'src/utils/validators';

const priorities = ['NONE', 'LOW', 'MEDIUM', 'HIGH'];
const workOrderStatuses = ['OPEN', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETE'];
const assetStatusValues = assetStatuses.map(({ status }) => status);
const emailLists: ImportKeys[] = [
  'assignedToEmails',
  'workersEmails',
  'usersEmails'
];
const singleEmails: ImportKeys[] = ['primaryUserEmail', 'completedByEmail'];

// Retain the existing French aliases and labels used by the shipped templates.
const choiceAliases: Record<string, string[]> = {
  NONE: ['Aucune', 'Yok'],
  LOW: ['Basse'],
  MEDIUM: ['Moyenne'],
  HIGH: ['Haute', 'Yüksek'],
  OPEN: ['Ouvert', 'Açık'],
  IN_PROGRESS: ['En cours'],
  ON_HOLD: ['En pause'],
  COMPLETE: ['Terminé', 'Complet', 'Tamam'],
  OPERATIONAL: ['Opérationnel', 'Operasyonel'],
  DOWN: ['En panne', 'Kapalı'],
  STANDBY: ['En attente'],
  INSPECTION_SCHEDULED: ['Denetim Planlandı'],
  EMERGENCY_SHUTDOWN: ['Acil Kapama']
};

const normalizeChoice = (text: string) =>
  text.trim().toUpperCase().replace(/\s+/g, '_');

type TextColumnResult =
  | { value: string | string[] | null }
  | {
      error:
        | 'import_type_email'
        | 'import_type_email_list'
        | 'import_type_choice';
      choices?: string;
    };

export const parseImportTextColumn = (
  entity: EntityType,
  key: ImportKeys,
  raw: unknown,
  t: (key: string) => string
): TextColumnResult | undefined => {
  const text = typeof raw === 'string' ? raw.trim() : undefined;
  const blank = raw == null || text === '';

  if (emailLists.includes(key)) {
    if (blank) return { value: [] };
    const emails = text?.split(',').map((email) => email.trim());
    return emails?.every((email) => emailRegExp.test(email))
      ? { value: emails }
      : { error: 'import_type_email_list' };
  }
  if (singleEmails.includes(key)) {
    if (blank) return { value: null };
    return text && emailRegExp.test(text)
      ? { value: text }
      : { error: 'import_type_email' };
  }
  if (key !== 'priority' && key !== 'status') return undefined;
  if (blank) return { value: null };

  const choices =
    key === 'priority'
      ? priorities
      : entity === 'assets'
      ? assetStatusValues
      : workOrderStatuses;
  const label = (choice: string) =>
    t(key === 'priority' ? `${choice.toLowerCase()}_priority` : choice);
  const normalized = text && normalizeChoice(text);
  const value =
    choices.find((choice) => choice === normalized) ??
    choices.find((choice) =>
      [label(choice), ...(choiceAliases[choice] ?? [])].some(
        (alias) => normalizeChoice(alias) === normalized
      )
    );
  if (!value) {
    return {
      error: 'import_type_choice',
      choices: choices.map(label).join(', ')
    };
  }
  // The asset importer expects display labels rather than enum codes.
  return {
    value:
      key === 'status' && entity === 'assets'
        ? normalized === value
          ? value.replace(/_/g, ' ')
          : text.replace(/\s+/g, ' ')
        : value
  };
};

const numericColumns: Partial<
  Record<ImportKeys, 'number' | 'int' | 'long' | 'date'>
> = {
  id: 'long',
  updateFrequency: 'int',
  estimatedDuration: 'number',
  longitude: 'number',
  latitude: 'number',
  acquisitionCost: 'number',
  cost: 'number',
  quantity: 'number',
  minQuantity: 'number',
  frequency: 'number',
  dueDateDelay: 'number',
  dueDate: 'date',
  completedOn: 'date',
  warrantyExpirationDate: 'date',
  startsOn: 'date',
  endsOn: 'date'
};

// Match the Java DTO's numeric coercions. In particular, Jackson accepts
// numeric tokens for integer fields even when they have a fractional part.
const doubleString =
  /^[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?[fd]?|0x(?:[\da-f]+(?:\.[\da-f]*)?|\.[\da-f]+)p[+-]?\d+[fd]?|infinity|inf|nan)$/i;

export const invalidColumnType = (key: ImportKeys, value: unknown) => {
  const type = numericColumns[key];
  if (!type || value == null || (typeof value === 'string' && !value.trim())) {
    return undefined;
  }
  if (typeof value === 'number') {
    if (
      type === 'int' &&
      (Math.trunc(value) < -2147483648 || Math.trunc(value) > 2147483647)
    ) return type;
    if (type === 'long' && (value < -(2 ** 63) || value > 2 ** 63)) return type;
    return undefined;
  }
  if (typeof value !== 'string') return type;
  const text = value.trim();
  if (type === 'number' || type === 'date') {
    return doubleString.test(text) ? undefined : type;
  }
  if (!/^[+-]?\d+$/.test(text)) return type;
  const integer = BigInt(text);
  const limit = BigInt(type === 'int' ? '2147483648' : '9223372036854775808');
  return integer < -limit || integer >= limit ? type : undefined;
};

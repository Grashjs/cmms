import type { EntityType } from 'src/hooks/useImport';
import {
  CustomField,
  CustomFieldEntityType,
  CustomFieldType
} from 'src/models/owns/customField';
import { SSF } from 'xlsx';

export const customFieldEntity: Record<EntityType, CustomFieldEntityType> = {
  'work-orders': CustomFieldEntityType.WORK_ORDER,
  assets: CustomFieldEntityType.ASSET,
  locations: CustomFieldEntityType.LOCATION,
  parts: CustomFieldEntityType.PART,
  meters: CustomFieldEntityType.METER,
  'preventive-maintenances': CustomFieldEntityType.WORK_ORDER
};

export const customFieldKey = (id: number): `customField_${number}` =>
  `customField_${id}`;

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const isoDateTime =
  /^(\d{4}-\d{2}-\d{2})[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?)(Z|[+-]\d{2}:\d{2})?$/i;
const pad = (part: number) => String(part).padStart(2, '0');

const validDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return (
    isoDate.test(value) &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
};

export const normalizeCustomField = (
  field: CustomField,
  raw: unknown,
  date1904: boolean
): { value?: string; invalid?: boolean } => {
  const original = raw == null ? '' : String(raw);
  const text = original.trim();
  if (!text) return {};

  switch (field.fieldType) {
    case CustomFieldType.NUMBER:
      if (
        /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) &&
        Number.isFinite(Number(text))
      ) {
        return { value: text };
      }
      break;
    case CustomFieldType.SINGLE_CHOICE:
      if (field.options?.includes(original)) return { value: original };
      if (field.options?.includes(text)) return { value: text };
      break;
    case CustomFieldType.DATE:
    case CustomFieldType.DATE_TIME: {
      if (typeof raw === 'number') {
        const parts = SSF.parse_date_code(raw, { date1904 });
        if (parts) {
          const date = `${String(parts.y).padStart(4, '0')}-${pad(
            parts.m
          )}-${pad(parts.d)}`;
          if (validDate(date)) {
            return {
              value:
                field.fieldType === CustomFieldType.DATE
                  ? date
                  : `${date}T${pad(parts.H)}:${pad(parts.M)}:${pad(parts.S)}Z`
            };
          }
        }
      } else if (field.fieldType === CustomFieldType.DATE) {
        if (validDate(text)) return { value: text };
      } else {
        const match = isoDateTime.exec(text);
        if (match && validDate(match[1])) {
          const date = new Date(`${match[1]}T${match[2]}${match[3] ?? 'Z'}`);
          if (!Number.isNaN(date.getTime()))
            return { value: date.toISOString() };
        }
      }
      break;
    }
    case CustomFieldType.LINK:
      try {
        if (
          /^https?:\/\/[^/\s?#]+/i.test(text) &&
          !/[\s\\]/.test(text) &&
          new URL(text).hostname
        ) {
          return { value: text };
        }
      } catch {
        // Invalid URLs are reported in the review step.
      }
      break;
    default:
      return { value: text };
  }
  return { invalid: true };
};

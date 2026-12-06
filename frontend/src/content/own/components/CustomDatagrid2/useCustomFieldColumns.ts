import { useContext, useEffect, useMemo } from 'react';
import { CompanySettingsContext } from 'src/contexts/CompanySettingsContext';
import {
  CustomFieldEntityType,
  CustomFieldType,
  CustomFieldValue
} from 'src/models/owns/customField';
import { getCustomFields } from 'src/slices/customField';
import { useDispatch, useSelector } from 'src/store';
import type { CustomDatagridColumn2 } from './index';

export default function useCustomFieldColumns<
  TRow extends { customFieldValues?: CustomFieldValue[] }
>(entityType: CustomFieldEntityType) {
  const dispatch = useDispatch();
  const { customFields } = useSelector((state) => state.customFields);
  const { getFormattedDate } = useContext(CompanySettingsContext);

  useEffect(() => {
    dispatch(getCustomFields()).catch((error) => {
      console.error('Error loading custom fields:', error);
    });
  }, [dispatch]);

  const customFieldColumns = useMemo<CustomDatagridColumn2<TRow>[]>(
    () =>
      customFields
        .filter((field) => field.entityType === entityType)
        .sort((a, b) => a.order - b.order)
        .map((field) => ({
          id: `customField_${field.id}`,
          header: field.label,
          accessorFn: (row) => {
            const value = row.customFieldValues?.find(
              (entry) => entry.customField.id === field.id
            )?.value;
            if (!value) return '';

            const isDate = field.fieldType === CustomFieldType.DATE;
            if (isDate || field.fieldType === CustomFieldType.DATE_TIME) {
              try {
                return getFormattedDate(value, isDate);
              } catch {
                return value;
              }
            }
            return value;
          },
          enableSorting: false,
          size: 200
        })),
    [customFields, entityType, getFormattedDate]
  );

  return { customFields, customFieldColumns };
}

import { createContext, FC, ReactNode, useEffect } from 'react';
import useAuth from '../hooks/useAuth';
import { addFiles } from '../slices/file';
import { useDispatch, useSelector } from '../store';
import { FileType } from '../models/file';
import { getUsersMini } from '../slices/user';
import { IField } from '../models/form';
import * as Yup from 'yup';
import { useTranslation } from 'react-i18next';
import PropTypes from 'prop-types';
import { getWOBaseFields } from '../utils/woBase';
import moment from 'moment-timezone';
import { useOffline } from '../offline/OfflineProvider';

type CompanySettingsContext = {
  getFormattedDate: (dateString: string | Date, hideTime?: boolean) => string;
  uploadFiles: (
    files: { uri: string; name: string; type: string }[],
    images: { uri: string; name: string; type: string }[],
    hidden?: boolean
  ) => Promise<{ id: number; type: FileType }[]>;
  getUserNameById: (id: number) => string | null;
  getWOFieldsAndShapes: (
    defaultFields: Array<IField>,
    defaultShape: { [key: string]: any },
    includeRequiredLocation?: boolean
  ) => [Array<IField>, { [key: string]: any }];
  getRequestFieldsAndShapes: () => [Array<IField>, { [key: string]: any }];
  getFormattedCurrency: (amount: number | string) => string;
};

// eslint-disable-next-line @typescript-eslint/no-redeclare
export const CompanySettingsContext = createContext<CompanySettingsContext>(
  {} as CompanySettingsContext
);

const hasValue = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.length > 0
    : value !== null && value !== undefined;

export const CompanySettingsProvider: FC<{ children: ReactNode }> = (props) => {
  const { companySettings, getFilteredFields, isAuthenticated } = useAuth();
  const offline = useOffline();
  const dispatch = useDispatch();
  const { generalPreferences, workOrderRequestConfiguration } =
    companySettings ?? {
      dateFormat: 'DDMMYY',
      currency: { code: '$' },
      timeZone: moment.tz.guess()
    };
  const { allUsersMini } = useSelector((state) => state.users);
  const { workOrderConfiguration } = companySettings ?? {
    workOrderFieldConfigurations: []
  };
  const { children } = props;
  const { t }: { t: any } = useTranslation();

  const getFormattedDate = (dateString: string | Date, hideTime?: boolean) => {
    if (!dateString) return '';

    const tz = generalPreferences.timeZone;
    const date = moment.tz(dateString, tz);
    const month = date.format('MM');
    const day = date.format('DD');
    const year = date.format('YY');
    const time = hideTime ? '' : date.format('HH:mm');

    if (generalPreferences.dateFormat === 'MMDDYY') {
      return `${month}/${day}/${year} ${time}`.trim();
    } else {
      return `${day}/${month}/${year} ${time}`.trim();
    }
  };
  const getFormattedCurrency = (amount: number): string => {
    const code = generalPreferences.currency.code;
    const currenciesToReverse = ['$'];
    return currenciesToReverse.includes(code)
      ? `${code} ${amount} `
      : `${amount} ${code}`;
  };
  const uploadFiles = async (
    files: { uri: string; name: string; type: string }[],
    images: { uri: string; name: string; type: string }[],
    hidden?: boolean
  ): Promise<{ id: number; type: FileType }[]> => {
    let result: { id: number; type: FileType }[] = [];
    if (files?.length) {
      await dispatch(addFiles(files, 'OTHER', undefined, `${hidden}`)).then(
        (fileIds) => {
          if (Array.isArray(fileIds))
            result = [
              ...fileIds.map((id) => {
                return { id, type: 'OTHER' as const };
              })
            ];
        }
      );
    }
    if (images?.length) {
      await dispatch(addFiles(images, 'IMAGE', undefined, `${hidden}`)).then(
        (images) => {
          if (Array.isArray(images))
            result = [
              ...result,
              ...images.map((imageId) => {
                return { id: imageId, type: 'IMAGE' as const };
              })
            ];
        }
      );
    }
    return result;
  };

  const getUserNameById = (id: number) => {
    const localUsers = offline.readable
      ? offline.prepared
          .flatMap(({ workOrder }) => [
            workOrder?.primaryUser,
            ...(workOrder?.assignedTo ?? []),
            workOrder?.completedBy
          ])
          .filter(Boolean)
      : [];
    const user =
      localUsers.find((user) => user.id === id) ??
      allUsersMini.find((user) => user.id === id);
    return user ? `${user.firstName} ${user.lastName}` : null;
  };
  const getWOFieldsAndShapes = (
    defaultFields: Array<IField>,
    defaultShape,
    includeRequiredLocation = false
  ): [Array<IField>, { [key: string]: any }] => {
    const visibleFields = getFilteredFields(defaultFields);
    // The offline creation endpoint requires the company’s mandatory location,
    // even when the user normally hides locations in their interface.
    const showRequiredLocation = includeRequiredLocation &&
      workOrderConfiguration.workOrderFieldConfigurations.some(
        ({ fieldName, fieldType }) => fieldName === 'location' && fieldType === 'REQUIRED'
      );
    const fields = showRequiredLocation
      ? defaultFields.filter(
          (field) => field.name === 'location' || visibleFields.includes(field)
        )
      : [...visibleFields];
    let shape = { ...defaultShape };
    const fieldsToConfigure = [
      'asset',
      'description',
      'priority',
      'images',
      'primaryUser',
      'assignedTo',
      'team',
      'location',
      'dueDate',
      'category',
      'purchaseOrder',
      'files',
      'signature'
    ];
    const fieldMap = { images: 'image' };
    fieldsToConfigure.forEach((name) => {
      const trueFieldName = fieldMap[name] || name;
      const fieldConfig =
        workOrderConfiguration.workOrderFieldConfigurations.find(
          (woFC) => woFC.fieldName === name
        );
      const fieldIndexInFields = fields.findIndex(
        (field) => field.name === trueFieldName
      );
      if (fieldIndexInFields !== -1) {
        if (fieldConfig.fieldType === 'REQUIRED') {
          fields[fieldIndexInFields] = {
            ...fields[fieldIndexInFields],
            required: true
          };
          const requiredMessage = t('required_field');
          let yupSchema;
          switch (fields[fieldIndexInFields].type) {
            case 'text':
              yupSchema = Yup.string().required(requiredMessage).nullable();
              break;
            case 'date':
              yupSchema = Yup.string().required(requiredMessage).nullable();
              break;
            case 'file':
              yupSchema = Yup.mixed()
                .nullable()
                .test('required', requiredMessage, hasValue);
              break;
            case 'number':
              yupSchema = Yup.number().required(requiredMessage).nullable();
              break;
            case 'select':
              if (fields[fieldIndexInFields].type2 === 'priority')
                yupSchema = Yup.string().required(requiredMessage);
              else if (fields[fieldIndexInFields].multiple) {
                yupSchema = Yup.array()
                  .nullable()
                  .min(1, requiredMessage)
                  .required(requiredMessage);
              } else {
                yupSchema = Yup.object().required(requiredMessage).nullable();
              }
              break;
            default:
              yupSchema = Yup.object().required(requiredMessage).nullable();
              break;
          }
          shape[trueFieldName] = yupSchema;
        } else if (fieldConfig.fieldType === 'HIDDEN') {
          fields.splice(fieldIndexInFields, 1);
        }
      }
    });
    return [fields, shape];
  };

  const getRequestFieldsAndShapes = (): [
    Array<IField>,
    { [key: string]: any }
  ] => {
    const defaultFields: Array<IField> = [...getWOBaseFields(t)];
    const defaultShape = {
      title: Yup.string().required(t('required_request_name'))
    };
    let fields = [...getFilteredFields(defaultFields)];
    let shape = { ...defaultShape };
    const fieldsToConfigure = [
      'asset',
      'location',
      'primaryUser',
      'category',
      'dueDate',
      'team'
    ];
    fieldsToConfigure.forEach((name) => {
      const fieldConfig =
        workOrderRequestConfiguration.fieldConfigurations.find(
          (fc) => fc.fieldName === name
        );
      const fieldIndexInFields = fields.findIndex(
        (field) => field.name === name
      );
      if (fieldConfig.fieldType === 'REQUIRED') {
        fields[fieldIndexInFields] = {
          ...fields[fieldIndexInFields],
          required: true
        };
        const requiredMessage = t('required_field');
        let yupSchema;
        switch (fields[fieldIndexInFields].type) {
          case 'text':
            yupSchema = Yup.string().required(requiredMessage);
            break;
          case 'date':
            yupSchema = Yup.string().required(requiredMessage);
            break;
          case 'number':
            yupSchema = Yup.number().required(requiredMessage);
            break;
          default:
            yupSchema = Yup.object().required(requiredMessage).nullable();
            break;
        }
        shape[name] = yupSchema;
      } else if (fieldConfig.fieldType === 'HIDDEN') {
        fields.splice(fieldIndexInFields, 1);
      }
    });

    return [fields, shape];
  };
  useEffect(() => {
    if (isAuthenticated && offline.networkAvailable)
      dispatch(getUsersMini(true));
  }, [isAuthenticated, offline.networkAvailable]);
  return (
    <CompanySettingsContext.Provider
      value={{
        getFormattedDate,
        uploadFiles,
        getUserNameById,
        getWOFieldsAndShapes,
        getRequestFieldsAndShapes,
        getFormattedCurrency
      }}
    >
      {children}
    </CompanySettingsContext.Provider>
  );
};

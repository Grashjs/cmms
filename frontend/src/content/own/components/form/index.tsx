import {
  Box,
  Button,
  CircularProgress,
  Grid,
  TextField,
  Typography,
  useTheme
} from '@mui/material';
import { Formik, FormikProps } from 'formik';
import { useTranslation } from 'react-i18next';
import FormikErrorFocus from 'formik-error-focus';
import * as Yup from 'yup';
import { ObjectSchema } from 'yup';
import { IField, IHash } from '../../type';
import CheckBoxForm from './CheckBoxForm';
import Field from './Field';
import FileUpload from '../FileUpload';
import DateTimePicker from '@mui/lab/DateTimePicker';
import DatePicker from '@mui/lab/DatePicker';
import CustomSwitch from './CustomSwitch';
import SelectMapCoordinates from './SelectMapCoordinates';
import SelectPartQuantities from './SelectPartQuantities';
import useAuth from '../../../../hooks/useAuth';
import { CustomSelect } from './CustomSelect2';
import SignaturePad from './SignaturePad';
import DateRangePicker from './DateRangePicker';
import { format, isValid } from 'date-fns';
import { parseCalendarDate } from '../../../../utils/dates';

interface PropsType {
  fields: Array<IField>;
  values?: IHash<any>;
  onSubmit?: (values: IHash<any>) => Promise<any>;
  onCanceled?: () => void;
  onChange?: any;
  submitText?: string;
  validation?: ObjectSchema<any>;
  isLoading?: boolean;
  isButtonEnabled?: (values: IHash<any>, ...props: any[]) => boolean;
  enableReinitialize?: boolean;
  nextToButton?: React.ReactNode;
}

export default (props: PropsType) => {
  const { t }: { t: any } = useTranslation();
  const theme = useTheme();
  const shape: IHash<any> = {};
  const {
    companySettings: { generalPreferences }
  } = useAuth();

  props.fields.forEach((f) => {
    shape[f.name] = Yup.string();
    if (f.required) {
      shape[f.name] = shape[f.name].required();
    }
  });

  const validationSchema = Yup.object().shape(shape);

  const handleChange = (formik: FormikProps<IHash<any>>, field: string, e) => {
    if (formik.isSubmitting) return;
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    props.onChange && props.onChange({ field, e });
    if (props.fields.length == 1) {
      formik.setFieldTouched(field, true);
    }
    formik.setFieldValue(field, e);
    return formik.handleChange(field);
  };

  const handleKeyDown =
    (formik: FormikProps<IHash<any>>, multiple: boolean) =>
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey && !multiple) {
        e.preventDefault();
        formik.handleSubmit();
      }
    };

  const filterRelatedFields = (fields: IField[], formik): IField[] => {
    const fieldsClone = [...fields];
    const withRelatedFields = fields.filter(
      (field) => field.relatedFields?.length
    );
    withRelatedFields.forEach(({ relatedFields, name, type }) => {
      relatedFields.forEach((relatedField) => {
        if (
          formik.values[name] === relatedField.value ||
          formik.values[name]?.value === relatedField.value ||
          (type === 'switch' &&
            formik.values[name] &&
            (formik.values[name][0] === 'on') === relatedField.value) ||
          (formik.values[name] === undefined && !relatedField.value)
        ) {
          if (relatedField.hide) {
            const fieldToDeleteIndex = fieldsClone.findIndex(
              (field) => field.name === relatedField.field
            );
            fieldsClone.splice(fieldToDeleteIndex, 1);
          }
        }
      });
    });
    return fieldsClone;
  };
  return (
    <>
      <Formik<IHash<any>>
        validationSchema={props.validation || validationSchema}
        validate={(values) => {
          const errors: IHash<string> = {};
          props.fields.forEach(({ name, type, withTime }) => {
            const value = values[name];
            if (
              type === 'date' &&
              withTime === false &&
              value instanceof Date &&
              !isValid(value)
            ) {
              errors[name] = t('invalid_date', {
                defaultValue: 'Enter a valid date'
              });
            }
          });
          return errors;
        }}
        validateOnChange={false}
        validateOnBlur={false}
        initialValues={props.values || {}}
        enableReinitialize={props.enableReinitialize}
        onSubmit={(
          values,
          { resetForm, setErrors, setStatus, setSubmitting }
        ) => {
          setSubmitting(true);
          props.onSubmit(values).finally(() => {
            // resetForm();
            setStatus({ success: true });
            setSubmitting(false);
          });
        }}
      >
        {(formik) => (
          <Grid container spacing={2}>
            {filterRelatedFields(props.fields, formik).map((field, index) => {
              const value = formik.values[field.name];
              const dateOnly = field.withTime === false;
              const Picker = dateOnly ? DatePicker : DateTimePicker;
              return (
                <Grid
                  item
                  xs={12}
                  lg={field.midWidth ? 6 : 12}
                  key={field.name}
                >
                  {field.type === 'select' ? (
                    <CustomSelect field={field} handleChange={handleChange} />
                  ) : field.type === 'checkbox' ? (
                    <CheckBoxForm
                      label={field.label}
                      onChange={(e) => {
                        handleChange(formik, field.name, e.target.checked);
                      }}
                      checked={formik.values[field.name]}
                    />
                  ) : field.type === 'groupCheckbox' ? (
                    <CheckBoxForm
                      label={field.label}
                      type="groupCheckbox"
                      listCheckbox={field.items}
                      key={field.name}
                    />
                  ) : field.type === 'switch' ? (
                    <CustomSwitch
                      title={field.label}
                      description={field.helperText}
                      name={field.name}
                      handleChange={(event) =>
                        handleChange(formik, field.name, event.target.checked)
                      }
                      checked={formik.values[field.name]}
                      disabled={formik.isSubmitting}
                    />
                  ) : field.type === 'titleGroupField' ? (
                    <Typography variant="h3" sx={{ pb: 1 }}>
                      {t(`${field.label}`)}
                    </Typography>
                  ) : field.type === 'file' ? (
                    <Box>
                      <FileUpload
                        multiple={field.multiple}
                        title={field.label}
                        type={field.fileType || 'file'}
                        description={t('upload')}
                        files={
                          Array.isArray(formik.values[field.name])
                            ? formik.values[field.name]
                            : formik.values[field.name]
                            ? [formik.values[field.name]]
                            : []
                        }
                        onDrop={(files) => {
                          formik.setFieldValue(field.name, files);
                        }}
                        error={formik.errors[field.name] || field.error}
                      />
                    </Box>
                  ) : field.type === 'date' ? (
                    <Box>
                      <Box pb={1}>
                        <b>{field.label}:</b>
                      </Box>
                      <Picker
                        disabled={formik.isSubmitting}
                        value={
                          dateOnly && typeof value === 'string'
                            ? value
                              ? parseCalendarDate(
                                  value,
                                  generalPreferences.timeZone
                                )
                              : null
                          : value ?? null
                        }
                        onChange={(newValue) => {
                          handleChange(
                            formik,
                            field.name,
                            dateOnly && isValid(newValue)
                              ? format(newValue, 'yyyy-MM-dd')
                              : newValue
                          );
                        }}
                        inputFormat={`${
                          generalPreferences.dateFormat === 'MMDDYY'
                            ? 'MM/dd/yyyy'
                            : 'dd/MM/yyyy'
                        }${dateOnly ? '' : ' HH:mm'}`}
                        {...(!dateOnly && { ampm: false })}
                        renderInput={(params) => (
                          <TextField
                            {...params}
                            fullWidth
                            placeholder={t('select_date')}
                            required={field?.required}
                            error={!!formik.errors[field.name] || field.error}
                            helperText={
                              typeof formik.errors[field.name] === 'string'
                                ? (formik.errors[field.name] as string)
                                : ''
                            }
                          />
                        )}
                      />
                    </Box>
                  ) : field.type === 'dateRange' ? (
                    <Box>
                      <Box pb={1}>
                        <b>{field.label}:</b>
                      </Box>
                      <DateRangePicker
                        value={formik.values[field.name]}
                        onChange={(range) => {
                          handleChange(formik, field.name, range);
                        }}
                        fullWidth
                        placeholder={t('select_date_range')}
                        required={field?.required}
                        error={!!formik.errors[field.name] || field.error}
                        helperText={
                          typeof formik.errors[field.name] === 'string'
                            ? (formik.errors[field.name] as string)
                            : ''
                        }
                      />
                    </Box>
                  ) : field.type === 'coordinates' ? (
                    <SelectMapCoordinates
                      selected={formik.values[field.name]}
                      onChange={(coordinates) => {
                        handleChange(formik, field.name, coordinates);
                      }}
                    />
                  ) : field.type === 'partQuantity' ? (
                    <SelectPartQuantities
                      selected={formik.values[field.name] ?? []}
                      onChange={(newPartQuantities) => {
                        handleChange(formik, field.name, newPartQuantities);
                      }}
                    />
                  ) : field.type === 'signature' ? (
                    <SignaturePad
                      label={field.label}
                      value={formik.values[field.name]}
                      disabled={formik.isSubmitting}
                      onChange={(signature) => {
                        handleChange(formik, field.name, signature);
                      }}
                    />
                  ) : (
                    <Field
                      key={index}
                      {...field}
                      isDisabled={formik.isSubmitting}
                      type={field.type}
                      label={field.label}
                      placeholder={field.placeholder}
                      value={formik.values[field.name]}
                      onBlur={formik.handleBlur}
                      // onChange={formik.handleChange}
                      onChange={(e) => {
                        handleChange(formik, field.name, e.target.value);
                      }}
                      onKeyDown={handleKeyDown(formik, field.multiple)}
                      error={!!formik.errors[field.name] || field.error}
                      errorMessage={formik.errors[field.name]}
                      fullWidth={field.fullWidth}
                    />
                  )}
                </Grid>
              );
            })}

            <Grid item xs={12}>
              <Button
                type="submit"
                sx={{
                  mt: { xs: 2, sm: 0 }
                }}
                onClick={() => formik.handleSubmit()}
                variant="contained"
                startIcon={
                  formik.isSubmitting ? <CircularProgress size="1rem" /> : null
                }
                disabled={
                  Boolean(formik.errors.submit) ||
                  formik.isSubmitting ||
                  (props.isButtonEnabled && !props.isButtonEnabled(formik.values))
                }
              >
                {t(props.submitText)}
              </Button>

              {props.onCanceled && (
                <Button
                  sx={{
                    mt: { xs: 2, sm: 0 }
                  }}
                  onClick={() => props.onCanceled}
                  variant="outlined"
                  disabled
                >
                  {t(props.submitText)}
                </Button>
              )}
              {props.nextToButton}
            </Grid>
            <FormikErrorFocus
              // See scroll-to-element for configuration options: https://www.npmjs.com/package/scroll-to-element
              offset={0}
              align={'bottom'}
              focusDelay={200}
              ease={'linear'}
              duration={500}
              formik={formik}
            />
          </Grid>
        )}
      </Formik>
    </>
  );
};

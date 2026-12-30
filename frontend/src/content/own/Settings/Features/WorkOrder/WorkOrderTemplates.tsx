import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  Switch,
  Typography
} from '@mui/material';
import * as Yup from 'yup';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useAuth from 'src/hooks/useAuth';
import { useDispatch, useSelector } from 'src/store';
import {
  changeWorkOrderTemplates,
  fetchWorkOrderTemplates
} from 'src/slices/workOrderTemplate';
import type { WorkOrderTemplate } from 'src/slices/workOrderTemplate';
import type { IField } from 'src/content/own/type';
import Form from 'src/content/own/components/form';
import ConfirmDialog from 'src/content/own/components/ConfirmDialog';
import {
  templateLines,
  templateFormValues
} from 'src/content/own/WorkOrders/templateFormValues';
import SettingsSection from '../../components/SettingsSection';

const templateValidation = Yup.object({
  name: Yup.string().trim().required(),
  title: Yup.string().trim().required(),
  description: Yup.string(),
  priority: Yup.object({
    value: Yup.string().oneOf(['HIGH', 'MEDIUM', 'LOW', 'NONE']).required()
  }).default(undefined).nullable(),
  tasks: Yup.array().of(Yup.object({
    taskBase: Yup.object({
      label: Yup.string(),
      taskType: Yup.string().required(),
      options: Yup.array().of(Yup.object({ label: Yup.string() }))
    })
  })),
  plannedParts: Yup.array().of(Yup.object({
    part: Yup.object({ id: Yup.number().required() }),
    quantity: Yup.number().required()
  }))
});

export default function WorkOrderTemplates() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const dispatch = useDispatch();
  const scope = `${user.companyId}:${user.id}`;
  const state = useSelector((store) => store.workOrderTemplates);
  const [editing, setEditing] = useState<WorkOrderTemplate | null>();
  const [deleting, setDeleting] = useState<WorkOrderTemplate>();
  const [invalid, setInvalid] = useState(false);
  const busy = state.status === 'pending';
  const templates = state.scope === scope ? state.templates : [];
  useEffect(() => {
    const request = dispatch(fetchWorkOrderTemplates(scope));
    return () => request.abort();
  }, [dispatch, scope]);
  const fields: IField[] = [
    { name: 'name', label: t('name'), type: 'text', required: true },
    { name: 'title', label: t('title'), type: 'text', required: true },
    {
      name: 'description',
      label: t('description'),
      type: 'text',
      multiple: true
    },
    {
      name: 'priority',
      label: t('priority'),
      type: 'select',
      type2: 'priority'
    },
    { name: 'tasks', label: t('tasks'), type: 'select', type2: 'task', hideTaskAssignments: true },
    { name: 'plannedParts', label: t('parts'), type: 'partQuantity' }
  ];

  return (
    <SettingsSection title={t('work_order_templates')}>
      <Stack spacing={2}>
        {state.scope === scope && state.status === 'failed' && (
          <Alert
            severity="error"
            action={
              <Button onClick={() => dispatch(fetchWorkOrderTemplates(scope))}>
                {t('try_again')}
              </Button>
            }
          >
            {t('work_order_templates_load_failed')}
          </Alert>
        )}
        <FormControlLabel
          label={t('work_order_templates_required')}
          control={
            <Switch
              checked={state.scope === scope && state.required}
              disabled={busy || !templates.length}
              onChange={(event) =>
                dispatch(
                  changeWorkOrderTemplates({
                    scope,
                    action: 'require',
                    required: event.target.checked
                  })
                )
              }
            />
          }
        />
        {templates.map((template) => (
          <Stack
            direction="row"
            alignItems="center"
            spacing={1}
            key={template.id}
          >
            <Typography sx={{ flex: 1 }}>{template.name}</Typography>
            <Button
              disabled={busy}
              onClick={() => {
                setInvalid(false);
                setEditing(template);
              }}
            >
              {t('edit')}
            </Button>
            <Button
              color="error"
              disabled={busy || (state.required && templates.length === 1)}
              onClick={() => setDeleting(template)}
            >
              {t('delete')}
            </Button>
          </Stack>
        ))}
        <Box>
          <Button
            variant="contained"
            disabled={busy || state.scope !== scope}
            onClick={() => {
              setInvalid(false);
              setEditing(null);
            }}
          >
            {t('add')}
          </Button>
        </Box>
      </Stack>
      <Dialog
        open={editing !== undefined}
        fullWidth
        maxWidth="sm"
        onClose={() => {
          if (!busy) setEditing(undefined);
        }}
      >
        <DialogTitle>{t('work_order_template')}</DialogTitle>
        <DialogContent dividers>
          {invalid && (
            <Alert severity="error">
              {t('work_order_template_invalid_lines')}
            </Alert>
          )}
          {state.status === 'failed' && (
            <Alert severity="error">{t('an_error_occured')}</Alert>
          )}
          {editing !== undefined && (
            <Form
              fields={fields}
              validation={templateValidation}
              values={
                editing
                  ? {
                      ...templateFormValues(editing, t),
                      name: editing.name
                    }
                  : {}
              }
              submitText={t('save')}
              isButtonEnabled={() => !busy}
              onSubmit={async (values) => {
                setInvalid(false);
                const lines = templateLines(values.tasks, values.plannedParts);
                if (!lines) {
                  setInvalid(true);
                  return;
                }
                const result = await dispatch(
                  changeWorkOrderTemplates({
                    scope,
                    action: 'save',
                    id: editing?.id,
                    template: {
                      name: values.name.trim(),
                      title: values.title.trim(),
                      description: values.description ?? '',
                      priority: values.priority?.value ?? 'NONE',
                      tasks: lines.templateTasks,
                      parts: lines.plannedParts
                    }
                  })
                );
                if (changeWorkOrderTemplates.fulfilled.match(result))
                  setEditing(undefined);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      {deleting && (
        <ConfirmDialog
          open
          question={t('delete_work_order_template', { name: deleting.name })}
          confirmText={t('delete')}
          onCancel={() => setDeleting(undefined)}
          onConfirm={() => {
            dispatch(
              changeWorkOrderTemplates({
                scope,
                action: 'delete',
                id: deleting.id
              })
            );
            setDeleting(undefined);
          }}
        />
      )}
    </SettingsSection>
  );
}

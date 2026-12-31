import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder';
import DeleteTwoToneIcon from '@mui/icons-material/DeleteTwoTone';
import EditTwoToneIcon from '@mui/icons-material/EditTwoTone';
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Tooltip,
  Typography
} from '@mui/material';
import { FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  SavedWorkOrderView,
  WorkOrderViewConfiguration
} from 'src/models/owns/workOrderView';
import {
  changeSavedWorkOrderView,
  clearSavedWorkOrderViewError,
  loadSavedWorkOrderViews
} from 'src/slices/savedWorkOrderView';
import { useDispatch, useSelector } from 'src/store';

type Edit =
  | { action: 'create' }
  | { action: 'rename' | 'delete'; view: SavedWorkOrderView };

export default function SavedViews({
  scope,
  getConfiguration,
  onApply
}: {
  scope: string;
  getConfiguration: () => WorkOrderViewConfiguration;
  onApply: (configuration: WorkOrderViewConfiguration, name: string) => void;
}) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const state = useSelector((store) => store.savedWorkOrderViews);
  const isCurrentScope = state.scope === scope;
  const views =
    isCurrentScope && state.loadStatus === 'ready' ? state.views : undefined;
  const loadFailed = isCurrentScope && state.loadStatus === 'failed';
  const saving = isCurrentScope && Boolean(state.saveRequestId);
  const error = isCurrentScope ? state.saveError : undefined;
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [edit, setEdit] = useState<Edit>();
  const [name, setName] = useState('');

  useEffect(() => {
    if (!open) return;
    const request = dispatch(loadSavedWorkOrderViews(scope));
    return () => request.abort();
  }, [open, attempt, dispatch, scope]);

  const startEdit = (next: Edit) => {
    dispatch(clearSavedWorkOrderViewError());
    setName(next.action === 'rename' ? next.view.name : '');
    setEdit(next);
  };
  const close = () => {
    if (saving) return;
    setOpen(false);
    setEdit(undefined);
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!edit || saving || (edit.action !== 'delete' && !name.trim())) return;
    const action = edit.action;
    const result = await dispatch(
      changeSavedWorkOrderView(
        action === 'create'
          ? {
              scope,
              action,
              name: name.trim(),
              configuration: getConfiguration()
            }
          : { scope, action, id: edit.view.id, name: name.trim() }
      )
    );
    if (changeSavedWorkOrderView.fulfilled.match(result)) setEdit(undefined);
  };

  return (
    <>
      <Button
        variant="outlined"
        startIcon={<BookmarkBorderIcon />}
        onClick={() => setOpen(true)}
      >
        {t('saved_views')}
      </Button>
      <Dialog
        open={open}
        onClose={close}
        fullWidth
        maxWidth="sm"
        aria-labelledby="wo-saved-views-title"
      >
        <DialogTitle id="wo-saved-views-title">{t('saved_views')}</DialogTitle>
        {edit ? (
          <form onSubmit={submit}>
            <DialogContent>
              {error !== undefined && (
                <Alert severity="error" sx={{ mb: 2 }}>
                  {error || t('an_error_occured')}
                </Alert>
              )}
              {edit.action === 'delete' ? (
                <Typography>
                  {t('delete_saved_view_confirmation', {
                    name: edit.view.name
                  })}
                </Typography>
              ) : (
                <TextField
                  autoFocus
                  fullWidth
                  required
                  label={t('name')}
                  value={name}
                  inputProps={{ maxLength: 80 }}
                  disabled={saving}
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </DialogContent>
            <DialogActions>
              <Button disabled={saving} onClick={() => setEdit(undefined)}>
                {t('cancel')}
              </Button>
              <Button
                type="submit"
                variant="contained"
                color={edit.action === 'delete' ? 'error' : 'primary'}
                disabled={saving || (edit.action !== 'delete' && !name.trim())}
              >
                {t(edit.action === 'delete' ? 'delete' : 'save')}
              </Button>
            </DialogActions>
          </form>
        ) : (
          <>
            <DialogContent>
              {loadFailed ? (
                <Alert
                  severity="error"
                  action={
                    <Button onClick={() => setAttempt((value) => value + 1)}>
                      {t('try_again')}
                    </Button>
                  }
                >
                  {t('an_error_occured')}
                </Alert>
              ) : !views ? (
                <Stack alignItems="center">
                  <CircularProgress size={24} aria-label={t('saved_views')} />
                </Stack>
              ) : views.length ? (
                <Stack spacing={1}>
                  {views.map((view) => (
                    <Stack
                      key={view.id}
                      direction="row"
                      alignItems="center"
                      spacing={1}
                    >
                      <Button
                        sx={{
                          flex: 1,
                          justifyContent: 'flex-start',
                          overflowWrap: 'anywhere'
                        }}
                        onClick={() => {
                          onApply(view.configuration, view.name);
                          close();
                        }}
                      >
                        {view.name}
                      </Button>
                      <Tooltip title={t('rename')} describeChild>
                        <IconButton
                          aria-label={`${t('rename')} ${view.name}`}
                          onClick={() => startEdit({ action: 'rename', view })}
                        >
                          <EditTwoToneIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={t('delete')} describeChild>
                        <IconButton
                          aria-label={`${t('delete')} ${view.name}`}
                          color="error"
                          onClick={() => startEdit({ action: 'delete', view })}
                        >
                          <DeleteTwoToneIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  ))}
                </Stack>
              ) : (
                <Typography>{t('no_saved_views')}</Typography>
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={close}>{t('close')}</Button>
              <Button
                variant="contained"
                disabled={!views}
                onClick={() => startEdit({ action: 'create' })}
              >
                {t('save_current_view')}
              </Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </>
  );
}

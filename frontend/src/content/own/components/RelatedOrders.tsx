import {
  Alert,
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  Link,
  List,
  ListItem,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useAuth from 'src/hooks/useAuth';
import PurchaseOrder from 'src/models/owns/purchaseOrder';
import { PermissionEntity } from 'src/models/owns/role';
import WorkOrder from 'src/models/owns/workOrder';
import {
  clearRelatedSearch,
  clearRelatedOrders,
  emptyRelatedOrders,
  loadRelatedOrders,
  prepareRelatedSearch,
  RelatedOrder,
  saveRelatedOrders,
  searchRelatedOrders,
  unlinkRelatedOrder
} from 'src/slices/relatedOrders';
import { useDispatch, useSelector } from 'src/store';
import { getErrorMessage } from 'src/utils/api';
import { getPurchaseOrderUrl, getWorkOrderUrl } from 'src/utils/urlPaths';
import ConfirmDialog from './ConfirmDialog';

interface Props {
  id: number;
  source: 'purchaseOrder' | 'workOrder';
  canLink: boolean;
  canSearch?: boolean;
  readOnly?: boolean;
}

export default function RelatedOrders({
  id,
  source,
  canLink,
  canSearch = true,
  readOnly = false
}: Props) {
  const canOpenPicker = canLink && canSearch;
  const { t } = useTranslation();
  const { user, hasEditPermission } = useAuth();
  const dispatch = useDispatch();
  const key = `${user.companyId}:${source}:${id}`;
  const {
    related,
    results,
    lastPage,
    searching,
    busy,
    loading,
    error,
    searchError
  } = useSelector(
    (state) => state.relatedOrders.byKey[key] ?? emptyRelatedOrders
  );
  const [pageNumber, setPageNumber] = useState(0);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<RelatedOrder[]>([]);
  const saving = useRef(false);
  const [unlinkTarget, setUnlinkTarget] = useState<RelatedOrder | null>(null);
  const [dialogError, setDialogError] = useState('');
  const [unlinkError, setUnlinkError] = useState('');
  const [retry, setRetry] = useState(0);
  const fromPO = source === 'purchaseOrder';
  const title = t(fromPO ? 'related_work_orders' : 'related_purchase_orders');
  const linkTitle = t(fromPO ? 'link_wo' : 'link_purchase_orders');
  const errorFallback = t('an_error_occured');

  useEffect(() => {
    const request = dispatch(
      loadRelatedOrders({ key, source, id, errorFallback })
    );
    return () => request.abort();
  }, [dispatch, key, source, id, errorFallback, retry, canLink]);

  useEffect(
    () => () => {
      dispatch(clearRelatedOrders(key));
    },
    [dispatch, key]
  );

  useEffect(() => {
    if (!canLink || readOnly) setUnlinkTarget(null);
  }, [canLink, readOnly]);

  useEffect(() => {
    if (!open || !canOpenPicker) return;
    dispatch(prepareRelatedSearch(key));
    setDialogError('');
    let request: { abort: () => void } | undefined;
    const timer = setTimeout(
      () => {
        request = dispatch(
          searchRelatedOrders({
            key,
            source,
            id,
            pageNumber,
            query,
            errorFallback
          })
        );
      },
      fromPO ? (query ? 1300 : 0) : 300
    );
    return () => {
      clearTimeout(timer);
      request?.abort();
    };
  }, [
    dispatch,
    open,
    canOpenPicker,
    key,
    source,
    fromPO,
    id,
    pageNumber,
    query,
    errorFallback
  ]);

  function closeDialog() {
    setOpen(false);
    setQuery('');
    setPageNumber(0);
    setSelected([]);
    dispatch(clearRelatedSearch(key));
    setDialogError('');
  }

  function mutationError(failure: unknown) {
    const message = getErrorMessage(failure, errorFallback);
    return message === 'conflict_error'
      ? t('related_orders_pending_required')
      : message;
  }

  async function unlinkOrder(target: number) {
    if (readOnly || !canLink || busy || loading) return;
    setUnlinkError('');
    try {
      await dispatch(
        unlinkRelatedOrder({ key, source, id, target, errorFallback })
      ).unwrap();
    } catch (failure) {
      setUnlinkError(mutationError(failure));
    } finally {
      setRetry((value) => value + 1);
    }
  }

  async function saveLinks() {
    if (
      readOnly ||
      saving.current ||
      busy ||
      loading ||
      !canOpenPicker ||
      !selected.length
    )
      return;
    saving.current = true;
    setDialogError('');
    try {
      const { failed, saved, reason } = await dispatch(
        saveRelatedOrders({
          key,
          source,
          id,
          targets: selected.map((order) => order.id),
          errorFallback
        })
      ).unwrap();
      setRetry((value) => value + 1);
      if (failed.length) {
        setSelected(selected.filter((order) => failed.includes(order.id)));
        setDialogError(
          t('related_orders_save_failed', {
            saved,
            failed: failed.length,
            reason:
              reason === 'conflict_error'
                ? t('related_orders_pending_required')
                : reason
          })
        );
      } else {
        closeDialog();
      }
    } catch (failure) {
      setDialogError(mutationError(failure));
    } finally {
      saving.current = false;
    }
  }

  const available = results?.filter((candidate) => {
    if (related.some((order) => order.id === candidate.id)) return false;
    if (fromPO)
      return hasEditPermission(
        PermissionEntity.WORK_ORDERS,
        candidate as WorkOrder
      );
    const po = candidate as PurchaseOrder;
    return (
      po.status === 'PENDING' &&
      hasEditPermission(PermissionEntity.PURCHASE_ORDERS, po)
    );
  });
  return (
    <Box sx={{ mt: 2 }}>
      <Typography variant="h3">{title}</Typography>
      {unlinkError && (
        <Alert
          severity="error"
          role="alert"
          onClose={readOnly ? undefined : () => setUnlinkError('')}
        >
          {unlinkError}
        </Alert>
      )}
      {error && (
        <Alert
          severity="error"
          role="alert"
          action={
            <Button
              onClick={() => setRetry((value) => value + 1)}
              disabled={readOnly || busy || loading}
            >
              {t('related_orders_reload')}
            </Button>
          }
        >
          {error}
        </Alert>
      )}
      {loading && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 64
          }}
        >
          <CircularProgress
            size={24}
            aria-label={t('related_orders_loading')}
          />
        </Box>
      )}
      {!loading && !error && !related.length && (
        <Typography
          sx={(theme) => ({ mt: 1, color: theme.colors.alpha.black[70] })}
        >
          {t('no_results')}
        </Typography>
      )}
      <List>
        {related.map((order) => (
          <ListItem key={order.id} disableGutters sx={{ columnGap: 1 }}>
            {readOnly ? (
              <Typography component="span">
                {order.title ?? order.name} (#{order.id})
              </Typography>
            ) : (
              <Link
                href={
                  fromPO
                    ? getWorkOrderUrl(order.id)
                    : getPurchaseOrderUrl(order.id)
                }
              >
                {order.title ?? order.name} (#{order.id})
              </Link>
            )}
            {canLink && order.canUnlink && (
              <Button
                disabled={readOnly || busy || loading}
                onClick={() => setUnlinkTarget(order)}
              >
                {t('unlink_order')}
              </Button>
            )}
          </ListItem>
        ))}
      </List>
      {canLink && !readOnly && unlinkTarget && (
        <ConfirmDialog
          open
          question={t('confirm_unlink_order', {
            order: unlinkTarget.title ?? unlinkTarget.name
          })}
          confirmText={t('unlink_order')}
          onCancel={() => setUnlinkTarget(null)}
          onConfirm={() => {
            setUnlinkTarget(null);
            void unlinkOrder(unlinkTarget.id);
          }}
        />
      )}
      {canOpenPicker && (
        <Button
          variant="outlined"
          sx={{ mt: 1 }}
          disabled={readOnly || loading || busy}
          onClick={() => setOpen(true)}
        >
          {linkTitle}
        </Button>
      )}
      <Dialog
        fullWidth
        maxWidth="sm"
        open={open && canOpenPicker}
        onClose={() => {
          if (!busy) closeDialog();
        }}
      >
        <DialogTitle sx={{ p: 3 }}>
          <Typography variant="h4" gutterBottom>
            {linkTitle}
          </Typography>
        </DialogTitle>
        <Box
          component="form"
          onSubmit={(event) => {
            event.preventDefault();
            void saveLinks();
          }}
        >
          <DialogContent dividers sx={{ p: 3 }}>
            <Stack spacing={3}>
              {(dialogError || searchError) && (
                <Alert severity="error">{dialogError || searchError}</Alert>
              )}
              <Autocomplete<RelatedOrder, true, false, false>
                multiple
                filterSelectedOptions
                fullWidth
                clearOnBlur={false}
                options={[
                  ...selected.filter(
                    (item) => !available?.some((order) => order.id === item.id)
                  ),
                  ...(available ?? [])
                ]}
                value={selected}
                inputValue={query}
                disabled={busy}
                loading={searching}
                filterOptions={(options) => options}
                isOptionEqualToValue={(option, value) => option.id === value.id}
                getOptionLabel={(order) =>
                  fromPO && order.customId
                    ? `${order.title} - ${order.customId}`
                    : `${order.title ?? order.name} (#${order.id})`
                }
                onChange={(_, value) => setSelected(value)}
                onInputChange={(_, value, reason) => {
                  if (reason === 'input' || reason === 'clear') {
                    setQuery(value);
                    setPageNumber(0);
                  }
                }}
                renderInput={(params) => (
                  <TextField {...params} label={title} autoFocus />
                )}
              />
              {!fromPO && (pageNumber > 0 || !lastPage) && (
                <Stack direction="row" spacing={1}>
                  <Button
                    disabled={readOnly || busy || searching || pageNumber === 0}
                    onClick={() => setPageNumber((page) => page - 1)}
                  >
                    {t('related_orders_previous')}
                  </Button>
                  <Button
                    disabled={readOnly || busy || searching || lastPage}
                    onClick={() => setPageNumber((page) => page + 1)}
                  >
                    {t('related_orders_next')}
                  </Button>
                </Stack>
              )}
              <Stack direction="row" spacing={1}>
                <Button
                  variant="contained"
                  type="submit"
                  disabled={readOnly || !selected.length || busy || loading}
                  startIcon={busy ? <CircularProgress size="1rem" /> : null}
                >
                  {t('save')}
                </Button>
                <Button disabled={readOnly || busy} onClick={closeDialog}>
                  {t('cancel')}
                </Button>
              </Stack>
            </Stack>
          </DialogContent>
        </Box>
      </Dialog>
    </Box>
  );
}

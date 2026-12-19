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
import { Page, SearchCriteria } from 'src/models/owns/page';
import PurchaseOrder from 'src/models/owns/purchaseOrder';
import { PermissionEntity } from 'src/models/owns/role';
import WorkOrder from 'src/models/owns/workOrder';
import api, { getErrorMessage } from 'src/utils/api';
import { getPurchaseOrderUrl, getWorkOrderUrl } from 'src/utils/urlPaths';
import ConfirmDialog from './ConfirmDialog';

type RelatedOrder = {
  id: number;
  name?: string;
  title?: string;
  canUnlink?: boolean;
};

interface Props {
  id: number;
  source: 'purchaseOrder' | 'workOrder';
  canLink: boolean;
  canSearch?: boolean;
}

export default function RelatedOrders({
  id,
  source,
  canLink,
  canSearch = true
}: Props) {
  const canOpenPicker = canLink && canSearch;
  const { t } = useTranslation();
  const { hasEditPermission } = useAuth();
  const [related, setRelated] = useState<RelatedOrder[]>([]);
  const [results, setResults] = useState<RelatedOrder[] | null>(null);
  const [pageNumber, setPageNumber] = useState(0);
  const [lastPage, setLastPage] = useState(true);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<RelatedOrder[]>([]);
  const saving = useRef(false);
  const [unlinkTarget, setUnlinkTarget] = useState<RelatedOrder | null>(null);
  const [searching, setSearching] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unlinkError, setUnlinkError] = useState('');
  const [retry, setRetry] = useState(0);
  const fromPO = source === 'purchaseOrder';
  const endpoint = fromPO
    ? `purchase-orders/${id}/work-orders`
    : `work-orders/${id}/purchase-orders`;
  const title = t(fromPO ? 'related_work_orders' : 'related_purchase_orders');
  const linkTitle = t(fromPO ? 'link_wo' : 'link_purchase_orders');
  const errorFallback = t('an_error_occured');

  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setError('');
    api
      .get<RelatedOrder[]>(endpoint, { signal: request.signal })
      .then((orders) => {
        if (!request.signal.aborted) setRelated(orders);
      })
      .catch((failure) => {
        if (!request.signal.aborted)
          setError(getErrorMessage(failure, errorFallback));
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });
    return () => request.abort();
  }, [endpoint, errorFallback, retry, canLink]);

  useEffect(() => {
    if (!canLink) setUnlinkTarget(null);
  }, [canLink]);

  useEffect(() => {
    if (!open || !canOpenPicker) return;
    const request = new AbortController();
    setSearching(true);
    setResults(null);
    setDialogError('');
    const timer = setTimeout(async () => {
      const criteria: SearchCriteria = {
        pageNum: pageNumber,
        pageSize: 25,
        filterFields: query.trim()
          ? [
              {
                field: fromPO ? 'title' : 'name',
                operation: 'cn',
                value: query.trim()
              }
            ]
          : []
      };
      const options = { signal: request.signal };
      try {
        if (fromPO) {
          const page = await api.post<Page<WorkOrder>>(
            'work-orders/search',
            criteria,
            options
          );
          if (request.signal.aborted) return;
          setResults(
            page.content.filter((wo) =>
              hasEditPermission(PermissionEntity.WORK_ORDERS, wo)
            )
          );
          setLastPage(page.last);
        } else {
          const page = await api.post<Page<PurchaseOrder>>(
            'purchase-orders/search',
            criteria,
            options
          );
          if (request.signal.aborted) return;
          setResults(
            page.content.filter(
              (po) =>
                po.status === 'PENDING' &&
                hasEditPermission(PermissionEntity.PURCHASE_ORDERS, po)
            )
          );
          setLastPage(page.last);
        }
      } catch (failure) {
        if (!request.signal.aborted)
          setDialogError(getErrorMessage(failure, errorFallback));
      } finally {
        if (!request.signal.aborted) setSearching(false);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [
    open,
    canOpenPicker,
    pageNumber,
    query,
    fromPO,
    hasEditPermission,
    errorFallback
  ]);

  function closeDialog() {
    setOpen(false);
    setQuery('');
    setPageNumber(0);
    setLastPage(true);
    setSelected([]);
    setResults(null);
    setDialogError('');
  }

  function linkPath(target: number) {
    return `purchase-orders/${fromPO ? id : target}/work-orders/${
      fromPO ? target : id
    }`;
  }

  function mutationError(failure: unknown) {
    const message = getErrorMessage(failure, errorFallback);
    return message === 'conflict_error'
      ? t('related_orders_pending_required')
      : message;
  }

  async function unlinkOrder(target: number) {
    if (!canLink || busy || loading) return;
    setBusy(true);
    setUnlinkError('');
    try {
      await api.deletes(linkPath(target), { raw: true });
      setRetry((value) => value + 1);
    } catch (failure) {
      setUnlinkError(mutationError(failure));
      setRetry((value) => value + 1);
    } finally {
      setBusy(false);
    }
  }

  async function saveLinks() {
    if (saving.current || busy || loading || !canOpenPicker || !selected.length)
      return;
    saving.current = true;
    setBusy(true);
    setDialogError('');
    const failed: RelatedOrder[] = [];
    let reason = '';
    try {
      for (const order of selected) {
        try {
          await api.put(linkPath(order.id), { raw: true });
        } catch (failure) {
          failed.push(order);
          if (!reason) reason = mutationError(failure);
        }
      }
      setRetry((value) => value + 1);
      if (failed.length) {
        setSelected(failed);
        setDialogError(
          t('related_orders_save_failed', {
            saved: selected.length - failed.length,
            failed: failed.length,
            reason
          })
        );
      } else {
        closeDialog();
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const available = results?.filter(
    (candidate) => !related.some((order) => order.id === candidate.id)
  );
  return (
    <Box sx={{ mt: 2 }}>
      <Typography variant="h3">{title}</Typography>
      {unlinkError && (
        <Alert severity="error" role="alert" onClose={() => setUnlinkError('')}>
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
              disabled={busy || loading}
            >
              {t('related_orders_reload')}
            </Button>
          }
        >
          {error}
        </Alert>
      )}
      {loading && (
        <Typography role="status">{t('related_orders_loading')}</Typography>
      )}
      {!loading && !error && !related.length && (
        <Typography>{t('no_results')}</Typography>
      )}
      <List>
        {related.map((order) => (
          <ListItem key={order.id} disableGutters>
            <Link
              href={
                fromPO
                  ? getWorkOrderUrl(order.id)
                  : getPurchaseOrderUrl(order.id)
              }
            >
              {order.title ?? order.name} (#{order.id})
            </Link>
            {canLink && order.canUnlink && (
              <Button
                disabled={busy || loading}
                onClick={() => setUnlinkTarget(order)}
              >
                {t('unlink_order')}
              </Button>
            )}
          </ListItem>
        ))}
      </List>
      {canLink && unlinkTarget && (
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
          disabled={loading || busy}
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
              {dialogError && <Alert severity="error">{dialogError}</Alert>}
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
                  `${order.title ?? order.name} (#${order.id})`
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
              {(pageNumber > 0 || !lastPage) && (
                <Stack direction="row" spacing={1}>
                  <Button
                    disabled={busy || searching || pageNumber === 0}
                    onClick={() => setPageNumber((page) => page - 1)}
                  >
                    {t('related_orders_previous')}
                  </Button>
                  <Button
                    disabled={busy || searching || lastPage}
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
                  disabled={!selected.length || busy || loading}
                  startIcon={busy ? <CircularProgress size="1rem" /> : null}
                >
                  {t('save')}
                </Button>
                <Button disabled={busy} onClick={closeDialog}>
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

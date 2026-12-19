import useAuth from '../../../../hooks/useAuth';
import { CustomFieldEntityType } from '../../../../models/owns/customField';
import { PermissionEntity } from '../../../../models/owns/role';
import { PlanFeature } from '../../../../models/owns/subscriptionPlan';
import CustomFieldsManager from '../../components/CustomFields/CustomFieldsManager';
import FeatureErrorMessage from '../../components/FeatureErrorMessage';
import PermissionErrorMessage from '../../components/PermissionErrorMessage';

export default function PurchaseOrderCustomFields() {
  const { hasFeature, hasViewPermission } = useAuth();
  if (!hasViewPermission(PermissionEntity.SETTINGS)) {
    return <PermissionErrorMessage message="no_access_settings" />;
  }
  if (!hasFeature(PlanFeature.PURCHASE_ORDER)) {
    return <FeatureErrorMessage message="upgrade_po" />;
  }
  return (
    <CustomFieldsManager entityType={CustomFieldEntityType.PURCHASE_REQUEST} />
  );
}

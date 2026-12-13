import { useContext, useEffect, useState } from 'react';

import { Helmet } from 'react-helmet-async';

import { Box, Button, Grid } from '@mui/material';
import { useTranslation } from 'react-i18next';
import ProfileCover from './ProfileCover';
import RecentActivity from './RecentActivity';
import ProfileDetails from './ProfileDetails';
import { TitleContext } from '../../../contexts/TitleContext';
import useAuth from '../../../hooks/useAuth';
import api from '../../../utils/api';
import { useNavigate } from 'react-router-dom';
import { CustomSnackBarContext } from '../../../contexts/CustomSnackBarContext';

function UserProfile() {
  const { user, logoutAll } = useAuth();
  const [loggingOutAll, setLoggingOutAll] = useState(false);
  const navigate = useNavigate();
  const { showSnackBar } = useContext(CustomSnackBarContext);
  const { t } = useTranslation();
  const { setTitle } = useContext(TitleContext);
  useEffect(() => {
    setTitle(t('profile'));
  }, []);

  if (!user) {
    return null;
  }

  const onDeleteAccount = async () => {
    if (window.confirm('Are you sure you want to delete your account?')) {
      const { success } = await api.post<{ success: boolean }>(
        `auth/delete-account-request`,
        {}
      );
      if (success) {
        showSnackBar(t('delete_account_email_confirmation'), 'warning');
      }
    }
  };

  const onLogoutAll = async () => {
    setLoggingOutAll(true);
    try {
      await logoutAll();
      navigate('/', { replace: true });
    } catch {
      showSnackBar(t('an_error_occured'), 'error');
      setLoggingOutAll(false);
    }
  };

  return (
    <>
      <Helmet>
        <title>{user.firstName} - Profile Details</title>
      </Helmet>
      <Grid
        sx={{
          px: 4
        }}
        container
        direction="row"
        justifyContent="center"
        alignItems="stretch"
        spacing={2}
      >
        <Grid item xs={12} md={4}>
          <ProfileCover user={user} />
        </Grid>
        <Grid item xs={12} md={8}>
          <RecentActivity />
        </Grid>
        <Grid item xs={12}>
          <ProfileDetails />
        </Grid>
        <Grid item xs={12}>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, mb: 2 }}>
            <Button
              onClick={onLogoutAll}
              variant="outlined"
              color="error"
              disabled={loggingOutAll}
            >
              {t('logout_all_devices')}
            </Button>
            <Button onClick={onDeleteAccount} variant="contained" color="error">
              {t('delete_account')}
            </Button>
          </Box>
        </Grid>
        {/*<Grid item xs={12} md={12}>*/}
        {/*  <MyCards />*/}
        {/*</Grid>*/}
      </Grid>
    </>
  );
}

export default UserProfile;

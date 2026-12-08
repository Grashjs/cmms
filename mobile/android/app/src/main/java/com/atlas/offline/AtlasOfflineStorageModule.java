package com.atlas.offline;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.fragment.app.FragmentActivity;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import java.io.File;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/** Native support for local offline access and private document viewing. */
public final class AtlasOfflineStorageModule extends ReactContextBaseJavaModule {
  private final Set<Uri> grantedUris = new HashSet<>();
  private Promise pendingVerification;
  private BiometricPrompt biometricPrompt;
  private ActivityResultLauncher<Intent> credentialLauncher;

  public AtlasOfflineStorageModule(ReactApplicationContext context) {
    super(context);
  }

  @Override public String getName() { return "AtlasOfflineStorage"; }

  @ReactMethod
  public void verifyLegacyDeviceOwner(String title, String fallbackLabel, Promise promise) {
    getReactApplicationContext().runOnUiQueueThread(() -> {
      if (pendingVerification != null) {
        promise.resolve("cancelled");
        return;
      }
      Activity current = getCurrentActivity();
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P || Build.VERSION.SDK_INT > Build.VERSION_CODES.Q
          || !(current instanceof FragmentActivity)) {
        promise.resolve("unavailable");
        return;
      }
      FragmentActivity activity = (FragmentActivity) current;
      KeyguardManager keyguard = activity.getSystemService(KeyguardManager.class);
      if (keyguard == null || !keyguard.isDeviceSecure()) {
        promise.resolve("unavailable");
        return;
      }

      pendingVerification = promise;
      try {
        int strong = BiometricManager.Authenticators.BIOMETRIC_STRONG;
        int availability = BiometricManager.from(activity).canAuthenticate(strong);
        if (availability != BiometricManager.BIOMETRIC_SUCCESS
            && availability != BiometricManager.BIOMETRIC_STATUS_UNKNOWN) {
          openDeviceCredential(activity, keyguard, title, promise);
          return;
        }

        biometricPrompt = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity),
            new BiometricPrompt.AuthenticationCallback() {
              @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                if (pendingVerification == promise && credentialLauncher == null)
                  finishVerification("verified");
              }

              @Override public void onAuthenticationError(int code, CharSequence message) {
                if (pendingVerification != promise || credentialLauncher != null) return;
                if (code == BiometricPrompt.ERROR_NEGATIVE_BUTTON || code == BiometricPrompt.ERROR_NO_BIOMETRICS
                    || code == BiometricPrompt.ERROR_HW_NOT_PRESENT || code == BiometricPrompt.ERROR_HW_UNAVAILABLE
                    || code == BiometricPrompt.ERROR_LOCKOUT || code == BiometricPrompt.ERROR_LOCKOUT_PERMANENT) {
                  openDeviceCredential(activity, keyguard, title, promise);
                } else if (code == BiometricPrompt.ERROR_USER_CANCELED || code == BiometricPrompt.ERROR_CANCELED) {
                  finishVerification("cancelled");
                } else {
                  finishVerification("failed");
                }
              }
            });
        // API 28 and 29 reject BIOMETRIC_STRONG combined with DEVICE_CREDENTIAL.
        biometricPrompt.authenticate(new BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setAllowedAuthenticators(strong)
            .setNegativeButtonText(fallbackLabel)
            .build());
      } catch (RuntimeException error) {
        finishVerification("failed");
      }
    });
  }

  @SuppressWarnings("deprecation")
  private void openDeviceCredential(FragmentActivity activity, KeyguardManager keyguard, String title, Promise promise) {
    try {
      Intent confirmation = keyguard.createConfirmDeviceCredentialIntent(title, null);
      if (confirmation == null) {
        finishVerification("unavailable");
        return;
      }
      // A previous activity result cannot answer a newly registered challenge.
      credentialLauncher = activity.getActivityResultRegistry().register(
          "atlas-offline-credential-" + UUID.randomUUID(),
          new ActivityResultContracts.StartActivityForResult(),
          result -> {
            if (pendingVerification == promise)
              finishVerification(result.getResultCode() == Activity.RESULT_OK ? "verified" : "cancelled");
          });
      credentialLauncher.launch(confirmation);
    } catch (RuntimeException error) {
      finishVerification("unavailable");
    }
  }

  private void finishVerification(String result) {
    Promise promise = pendingVerification;
    pendingVerification = null;
    biometricPrompt = null;
    if (credentialLauncher != null) {
      credentialLauncher.unregister();
      credentialLauncher = null;
    }
    if (promise != null) promise.resolve(result);
  }

  @Override public void invalidate() {
    getReactApplicationContext().runOnUiQueueThread(() -> {
      BiometricPrompt prompt = biometricPrompt;
      finishVerification("cancelled");
      if (prompt != null) prompt.cancelAuthentication();
    });
    super.invalidate();
  }

  @ReactMethod
  public void openDocument(String value, String name, String mimeType, Promise promise) {
    getReactApplicationContext().runOnUiQueueThread(() -> {
      try {
        Uri source = Uri.parse(value);
        if (!"file".equals(source.getScheme()) || source.getPath() == null)
          throw new IllegalArgumentException("A private file is required");
        File root = new File(getReactApplicationContext().getFilesDir(), "atlas-offline").getCanonicalFile();
        File file = new File(source.getPath()).getCanonicalFile();
        if (!file.getPath().startsWith(root.getPath() + File.separator) || !file.isFile())
          throw new IllegalArgumentException("File is outside private offline storage");
        // Reuse Expo's non-exported FileProvider for private offline files.
        Uri uri = FileProvider.getUriForFile(getReactApplicationContext(),
          getReactApplicationContext().getPackageName() + ".FileSystemFileProvider", file);
        Intent view = new Intent(Intent.ACTION_VIEW)
          .setDataAndType(uri, mimeType)
          .putExtra(Intent.EXTRA_TITLE, name)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        view.setClipData(ClipData.newRawUri(name, uri));
        getReactApplicationContext().startActivity(view);
        grantedUris.add(uri);
        promise.resolve(null);
      } catch (ActivityNotFoundException error) {
        promise.reject("offline.file.viewer_unavailable", "No document viewer is available", error);
      } catch (Exception error) {
        promise.reject("offline.file.open", "Unable to open the private document", error);
      }
    });
  }

  @ReactMethod
  public void closeDocument(Promise promise) {
    getReactApplicationContext().runOnUiQueueThread(() -> {
      for (Uri uri : grantedUris)
        getReactApplicationContext().revokeUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
      grantedUris.clear();
      promise.resolve(null);
    });
  }
}

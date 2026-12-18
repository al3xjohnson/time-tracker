// Run inside the app so macOS checks Clockstitch's bundle identity.
#import <UserNotifications/UserNotifications.h>
#include <node_api.h>

static void deliver(napi_env env, napi_value callback, void *context, void *data) {
    if (!env) return;
    napi_value receiver, status;
    napi_get_undefined(env, &receiver);
    napi_create_string_utf8(env, data, NAPI_AUTO_LENGTH, &status);
    napi_call_function(env, receiver, callback, 1, &status, NULL);
}

static napi_value check(napi_env env, napi_callback_info info) {
    size_t count = 1;
    napi_value callback, name;
    napi_get_cb_info(env, info, &count, &callback, NULL, NULL);
    napi_create_string_utf8(env, "notificationPermission", NAPI_AUTO_LENGTH, &name);
    napi_threadsafe_function reply;
    if (!count || napi_create_threadsafe_function(env, callback, NULL, name, 0, 1,
            NULL, NULL, NULL, deliver, &reply) != napi_ok) {
        napi_throw_error(env, NULL, "Cannot check notification permission");
        return NULL;
    }
    void (^finish)(const char *) = ^(const char *status) {
        napi_call_threadsafe_function(reply, (void *)status, napi_tsfn_nonblocking);
        napi_release_threadsafe_function(reply, napi_tsfn_release);
    };
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        switch (settings.authorizationStatus) {
            case UNAuthorizationStatusNotDetermined: {
                [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
                    completionHandler:^(BOOL granted, NSError *error) {
                        finish(error ? "unknown" : granted ? "allowed" : "disabled");
                    }];
                break;
            }
            case UNAuthorizationStatusDenied:
                finish("disabled");
                break;
            case UNAuthorizationStatusAuthorized:
                finish(settings.alertSetting == UNNotificationSettingDisabled ||
                       settings.alertStyle == UNAlertStyleNone ? "quiet" : "allowed");
                break;
            case UNAuthorizationStatusProvisional:
                finish("quiet");
                break;
            default:
                finish("unknown");
        }
    }];
    return NULL;
}

NAPI_MODULE_INIT() {
    napi_value function;
    napi_create_function(env, "check", NAPI_AUTO_LENGTH, check, NULL, &function);
    return function;
}

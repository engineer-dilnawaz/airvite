// The Wi-Fi's name on a Mac, read inside LANDrop itself: since macOS 15 the system tells it only to an app with
// Location access, and only that app's own requests show macOS's prompt (a helper program's never do). Loaded by
// apps/desktop/src/wifi-name.ts. It never asks for a location, only for the permission.
#import <CoreLocation/CoreLocation.h>
#import <CoreWLAN/CoreWLAN.h>
#include <node_api.h>

static CLLocationManager *manager;

static CLLocationManager *locationManager(void) {
    if (!manager) manager = [[CLLocationManager alloc] init];
    return manager;
}

static napi_value text(napi_env env, NSString *value) {
    napi_value result;
    if (!value) {
        napi_get_undefined(env, &result);
        return result;
    }
    napi_create_string_utf8(env, value.UTF8String, NAPI_AUTO_LENGTH, &result);
    return result;
}

/** "allowed", "denied", "ask" (not decided yet) or "off" (Location Services off for the whole Mac). */
static napi_value location(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        if (!CLLocationManager.locationServicesEnabled) return text(env, @"off");
        switch (locationManager().authorizationStatus) {
            case kCLAuthorizationStatusAuthorizedAlways: return text(env, @"allowed");
            case kCLAuthorizationStatusDenied:
            case kCLAuthorizationStatusRestricted: return text(env, @"denied");
            default: return text(env, @"ask");
        }
    }
}

/** Shows macOS's prompt when it hasn't been answered; the answer is read with location(). */
static napi_value ask(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        [locationManager() requestWhenInUseAuthorization];
        return text(env, nil);
    }
}

/** The Wi-Fi's name, or undefined when not on one or not allowed to know. */
static napi_value name(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        NSString *ssid = CWWiFiClient.sharedWiFiClient.interface.ssid;
        return text(env, ssid.length ? ssid : nil);
    }
}

static napi_value init(napi_env env, napi_value exports) {
    napi_property_descriptor props[] = {
        {"location", NULL, location, NULL, NULL, NULL, napi_default, NULL},
        {"ask", NULL, ask, NULL, NULL, NULL, napi_default, NULL},
        {"name", NULL, name, NULL, NULL, NULL, napi_default, NULL},
    };
    napi_define_properties(env, exports, 3, props);
    return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)

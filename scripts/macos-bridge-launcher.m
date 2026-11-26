#import <AppKit/AppKit.h>
#import <signal.h>
#import <unistd.h>

static volatile sig_atomic_t bridgePID = 0;
static void forwardSignal(int signalNumber) {
    if (bridgePID > 0) kill(bridgePID, signalNumber);
}

int main(void) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyAccessory];
        NSBundle *bundle = [NSBundle mainBundle];
        NSString *node = [bundle objectForInfoDictionaryKey:@"LumaNodePath"];
        NSString *runtime = [bundle objectForInfoDictionaryKey:@"LumaRuntimeRoot"];
        if (![node isAbsolutePath] || ![runtime isAbsolutePath]) return 1;

        NSTask *bridge = [[NSTask alloc] init];
        bridge.executableURL = [NSURL fileURLWithPath:node];
        bridge.arguments = @[[runtime stringByAppendingPathComponent:@"server/bridge.mjs"]];
        bridge.currentDirectoryURL = [NSURL fileURLWithPath:runtime isDirectory:YES];
        bridge.standardOutput = [NSFileHandle fileHandleWithStandardOutput];
        bridge.standardError = [NSFileHandle fileHandleWithStandardError];
        bridge.terminationHandler = ^(NSTask *task) {
            dispatch_async(dispatch_get_main_queue(), ^{ exit(task.terminationStatus); });
        };
        NSError *error = nil;
        if (![bridge launchAndReturnError:&error]) {
            NSLog(@"Luma could not start its bridge: %@", error.localizedDescription);
            return 1;
        }
        bridgePID = bridge.processIdentifier;
        signal(SIGTERM, forwardSignal);
        signal(SIGINT, forwardSignal);
        [app run];
    }
    return 0;
}

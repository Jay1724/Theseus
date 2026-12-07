#import "AccountsService.h"

@implementation AccountsService
+ (instancetype)shared {
    static AccountsService *instance = nil;
    if (instance == nil) { instance = [[AccountsService alloc] init]; }
    return instance;
}
- (void)loadAccounts {
    NSURL *url = [NSURL URLWithString:@"http://api.example-bank.test/v1/accounts"];
    [[NSURLConnection alloc] initWithRequest:[NSURLRequest requestWithURL:url] delegate:nil];
}
@end

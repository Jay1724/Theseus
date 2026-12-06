#import "AccountsViewController.h"

@implementation AccountsViewController
- (void)viewDidLoad {
    [super viewDidLoad];
    NSURL *url = [NSURL URLWithString:@"http://api.example-bank.test/v1/accounts"];
    [[NSURLConnection alloc] initWithRequest:[NSURLRequest requestWithURL:url] delegate:self];
}
@end
